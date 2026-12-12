"""Compliance gate tests: the rules that must never be bypassed."""
import pytest

from src.compliance.registry import (
    _domain_excluded, _in_scope, _matches_manual_only, host_matches, host_of,
)
from src.compliance.robots import parse_crawl_delay, summarize_rules


class TestHostParsing:
    def test_host_of_strips_credentials_port_and_case(self):
        assert host_of("https://user:pw@ANPP.dz:443/x") == "anpp.dz"
        assert host_of("https://www.anpp.dz/") == "www.anpp.dz"
        assert host_of("not a url") == ""

    def test_host_matches_allows_subdomains_only(self):
        assert host_matches("anpp.dz", "anpp.dz")
        assert host_matches("rcp.anpp.dz", "anpp.dz")
        assert not host_matches("evil-anpp.dz", "anpp.dz")
        assert not host_matches("anpp.dz.evil.com", "anpp.dz")
        assert not host_matches("anpp.dz", "")


class TestExcludedDomains:
    @pytest.mark.parametrize("url", [
        "https://wordpress.com/x",
        "https://www.wordpress.com/x",
        "https://facebook.com/x",
        "https://www.facebook.com/x",
        "https://x.com/x",
        "https://sub.reddit.com/x",
    ])
    def test_excluded(self, url):
        assert _domain_excluded(url)

    @pytest.mark.parametrize("url", [
        "https://anpp.dz/x",
        "https://base-donnees-publique.medicaments.gouv.fr/x",
    ])
    def test_not_excluded(self, url):
        assert _domain_excluded(url) == ""


class TestManualOnly:
    def test_apex_and_subdomain_of_msp(self):
        assert _matches_manual_only("https://msp.dz/nomenclature")
        assert _matches_manual_only("https://www.msp.dz/nomenclature/liste")
        assert _matches_manual_only("https://pharmacie.msp.dz/nomenclature")

    def test_other_paths_are_not_manual_only(self):
        assert _matches_manual_only("https://msp.dz/autre") == ""

    def test_ministry_nomenclature_page(self):
        assert _matches_manual_only("https://sante.gov.dz/nomenclature")


class TestScope:
    def test_scope_rejects_lookalike_domains(self):
        assert not _in_scope("https://evil-anpp.dz/x.pdf", "anpp.dz", "*")
        assert not _in_scope("https://anpp.dz@evil.com/x.pdf", "anpp.dz", "*")

    def test_scope_requires_a_base_domain(self):
        assert not _in_scope("https://anpp.dz/x.pdf", "", "*")

    def test_scope_path_prefix(self):
        assert _in_scope("https://anpp.dz/wpfd_file/x/", "anpp.dz", "/wpfd_file/")
        assert not _in_scope("https://anpp.dz/secret/", "anpp.dz", "/wpfd_file/")


class _FakeGateRegistry:
    """Offline SourceRegistry stand-in: cached checks + a stubbed evaluate()."""

    def __init__(self, checks=None, decision="REVIEW_REQUIRED"):
        import pandas as pd

        self.checks = pd.DataFrame(
            checks or [], columns=["check_id", "source_id", "decision"])
        self._decision = decision
        self.evaluated = []

    def evaluate(self, source_id, target_url, reviewer="collector"):
        from types import SimpleNamespace

        self.evaluated.append((source_id, target_url))
        return SimpleNamespace(
            decision=self._decision, reason="stub decision",
            check_id="CHK99999")

    def get(self, source_id):
        return {"base_domain": "example.test"}


class TestPharmnetCatalogueGate:
    def test_cached_automated_check_is_reused_without_evaluating(self):
        import main

        registry = _FakeGateRegistry(
            [{"check_id": "CHK00007", "source_id": "PHARMNET_CATALOG",
              "decision": "AUTOMATED"}],
            decision="REVIEW_REQUIRED")
        check_id, decision = main._pharmnet_catalogue_gate(registry)
        assert check_id == "CHK00007"
        assert decision["decision"] == "AUTOMATED"
        assert registry.evaluated == []

    def test_review_required_cache_is_not_reused_and_blocks(self):
        import main

        registry = _FakeGateRegistry(
            [{"check_id": "CHK00003", "source_id": "PHARMNET_CATALOG",
              "decision": "REVIEW_REQUIRED"}],
            decision="REVIEW_REQUIRED")
        check_id, decision = main._pharmnet_catalogue_gate(registry)
        assert check_id is None
        assert decision.decision == "REVIEW_REQUIRED"
        assert registry.evaluated == [
            ("PHARMNET_CATALOG", "https://pharmnet-dz.com/")]

    def test_missing_check_evaluates_and_automated_passes(self):
        import main

        registry = _FakeGateRegistry(decision="AUTOMATED")
        check_id, decision = main._pharmnet_catalogue_gate(registry)
        assert check_id == "CHK99999"
        assert decision.decision == "AUTOMATED"


class TestDiscoverGate:
    def _args(self):
        from types import SimpleNamespace

        return SimpleNamespace(source="ANPP_RCP", limit=1, med="MED001")

    def test_refused_gate_never_calls_discovery(self, monkeypatch, capsys):
        import main
        from src.discovery import registry as discovery_registry

        calls = []
        fake = _FakeGateRegistry(decision="REVIEW_REQUIRED")
        monkeypatch.setattr(main, "SourceRegistry", lambda: fake)
        monkeypatch.setattr(
            main, "_medicines",
            lambda _args: [{"medicine_id": "MED001", "inn": "paracetamol"}])
        monkeypatch.setattr(
            "src.collectors.http.build_session", lambda: object())
        monkeypatch.setattr(
            discovery_registry, "probe_url", lambda _sid: "https://example.test/")
        monkeypatch.setattr(
            discovery_registry, "discover", lambda *a, **k: calls.append(a))
        assert main.cmd_discover(self._args()) == 1
        assert calls == []
        assert "REFUSED ANPP_RCP" in capsys.readouterr().out
        assert fake.evaluated == [("ANPP_RCP", "https://example.test/")]

    def test_automated_gate_allows_discovery(self, monkeypatch):
        import main
        from src.discovery import registry as discovery_registry

        calls = []
        fake = _FakeGateRegistry(decision="AUTOMATED")
        monkeypatch.setattr(main, "SourceRegistry", lambda: fake)
        monkeypatch.setattr(
            main, "_medicines",
            lambda _args: [{"medicine_id": "MED001", "inn": "paracetamol"}])
        monkeypatch.setattr(
            "src.collectors.http.build_session", lambda: object())
        monkeypatch.setattr(
            discovery_registry, "probe_url", lambda _sid: "https://example.test/")

        def fake_discover(source_id, med, session, limiter, max_results=0):
            calls.append(source_id)
            return []

        monkeypatch.setattr(discovery_registry, "discover", fake_discover)
        assert main.cmd_discover(self._args()) is None
        assert calls == ["ANPP_RCP"]


class TestRobotsSummary:
    def test_empty_disallow_means_allow_all(self):
        rules = summarize_rules("User-agent: *\nDisallow:")
        assert "disallow" not in rules.lower()

    def test_disallow_is_reported(self):
        rules = summarize_rules("User-agent: *\nDisallow: /wp-admin/")
        assert "disallow: /wp-admin/" in rules.lower()

    def test_crawl_delay(self):
        assert parse_crawl_delay("User-agent: *\nCrawl-delay: 7") == 7.0
        assert parse_crawl_delay("User-agent: *\nDisallow: /x") == 0.0
