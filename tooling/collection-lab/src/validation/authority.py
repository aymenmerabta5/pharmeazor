"""Authority-level consistency between `config.yaml` and the source registry.

`config.yaml` is canonical. `data/metadata/sources.csv` is a derived cache:
`SourceRegistry.seed()` copies the configured rows at `init` time and nothing
re-syncs them afterwards, so a later config edit used to leave the two files
silently disagreeing. These helpers compare the two maps and compute the
minimal update; the `check-authority` and `sync-registry` commands own the I/O.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Mapping


@dataclass(frozen=True)
class AuthorityMismatch:
    """One source whose configured and registered levels differ."""

    source_id: str
    configured: str
    registered: str


@dataclass
class AuthorityReport:
    """Result of comparing the configured and registered authority maps."""

    mismatches: list[AuthorityMismatch] = field(default_factory=list)
    #: Configured sources with no registry row yet (run `init`/`sync-registry`).
    missing_registry: list[str] = field(default_factory=list)
    #: Registry rows that config.yaml no longer declares.
    unknown_registry: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        """True when every shared source agrees and no stale row exists."""
        return not self.mismatches and not self.unknown_registry


def compare_authority(
    configured: Mapping[str, str], registered: Mapping[str, str]
) -> AuthorityReport:
    """Compare two `source_id -> authority_level` maps."""
    report = AuthorityReport()
    for source_id in sorted(set(configured) | set(registered)):
        if source_id not in registered:
            report.missing_registry.append(source_id)
            continue
        if source_id not in configured:
            report.unknown_registry.append(source_id)
            continue
        want = str(configured[source_id]).strip()
        have = str(registered[source_id]).strip()
        if want != have:
            report.mismatches.append(
                AuthorityMismatch(source_id=source_id, configured=want, registered=have)
            )
    return report


def authority_updates(
    configured: Mapping[str, str], registered: Mapping[str, str]
) -> dict[str, tuple[str, str]]:
    """Return `source_id -> (old, new)` for every shared source that drifts."""
    report = compare_authority(configured, registered)
    return {
        mismatch.source_id: (mismatch.registered, mismatch.configured)
        for mismatch in report.mismatches
    }


def describe(report: AuthorityReport) -> list[str]:
    """Human-readable lines for the CLI, empty when the report is clean."""
    lines = [
        f"{mismatch.source_id}: config={mismatch.configured} "
        f"registry={mismatch.registered}"
        for mismatch in report.mismatches
    ]
    lines += [f"missing in registry: {source_id}" for source_id in report.missing_registry]
    lines += [f"not in config.yaml: {source_id}" for source_id in report.unknown_registry]
    return lines
