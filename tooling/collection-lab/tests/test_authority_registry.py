"""Authority consistency between config.yaml and the source registry."""
from src.validation.authority import (
    AuthorityMismatch,
    authority_updates,
    compare_authority,
    describe,
)

CONFIG = {
    "ANPP_RCP": "1",
    "SANTE_MSP": "1",
    "BDPM_FR": "3",
    "PHARMNET_CATALOG": "4",
}


class TestCompareAuthority:
    def test_matching_maps_are_ok(self):
        report = compare_authority(CONFIG, dict(CONFIG))
        assert report.ok
        assert report.mismatches == []

    def test_a_drifted_level_is_named(self):
        registered = {**CONFIG, "SANTE_MSP": "2"}
        report = compare_authority(CONFIG, registered)
        assert not report.ok
        assert report.mismatches == [AuthorityMismatch("SANTE_MSP", "1", "2")]

    def test_missing_and_unknown_rows_are_reported_separately(self):
        registered = {key: value for key, value in CONFIG.items() if key != "BDPM_FR"}
        registered["LEGACY"] = "2"
        report = compare_authority(CONFIG, registered)
        assert report.missing_registry == ["BDPM_FR"]
        assert report.unknown_registry == ["LEGACY"]
        assert not report.ok

    def test_levels_are_compared_as_strings(self):
        report = compare_authority({"SANTE_MSP": 1}, {"SANTE_MSP": "1"})
        assert report.ok


class TestAuthorityUpdates:
    def test_only_drifted_shared_sources_are_updated(self):
        registered = {**CONFIG, "SANTE_MSP": "2", "PHARMNET_CATALOG": "2"}
        assert authority_updates(CONFIG, registered) == {
            "PHARMNET_CATALOG": ("2", "4"),
            "SANTE_MSP": ("2", "1"),
        }

    def test_missing_or_unknown_rows_are_not_updates(self):
        registered = {"SANTE_MSP": "2", "LEGACY": "2"}
        assert authority_updates(CONFIG, registered) == {"SANTE_MSP": ("2", "1")}


class TestDescribe:
    def test_describe_is_empty_when_clean(self):
        assert describe(compare_authority(CONFIG, dict(CONFIG))) == []

    def test_describe_names_every_problem(self):
        registered = {"SANTE_MSP": "2", "LEGACY": "2"}
        lines = describe(compare_authority(CONFIG, registered))
        assert "SANTE_MSP: config=1 registry=2" in lines
        assert "missing in registry: ANPP_RCP" in lines
        assert "not in config.yaml: LEGACY" in lines
