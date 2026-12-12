"""Dehyphenation and deterministic ``cleaned_at`` regression checks.

A hard-wrapped PDF line ending in ``prescrip-`` followed by ``tion`` is one
word, and a rerun of the cleaner over the same inputs must stamp the same
``cleaned_at`` (derived from the source ``collected_at``), never the wall
clock, so artifacts and the manifest stay byte-identical.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

BASE = Path(__file__).resolve().parents[1]
if str(BASE) not in sys.path:
    sys.path.insert(0, str(BASE))

from pipeline.clean_corpus import (  # noqa: E402
    build_artifact,
    deterministic_cleaned_at,
    deterministic_summary_generated_at,
)
from pipeline.extractors import Block, ExtractedPart, _flush_paragraph, _pdf_blocks  # noqa: E402
from pipeline.text_utils import dehyphenate_join  # noqa: E402


class DehyphenationTest(unittest.TestCase):
    def test_prescrip_tion_joins_to_prescription(self) -> None:
        self.assertEqual(dehyphenate_join("prescrip-", "tion daily"), "prescription daily")

    def test_paragraph_flush_dehyphenates(self) -> None:
        blocks: list[Block] = []
        _flush_paragraph(["prescrip-", "tion daily"], blocks)
        self.assertEqual([block.text for block in blocks], ["prescription daily"])

    def test_pdf_blocks_dehyphenate_paragraph_and_bullet(self) -> None:
        blocks, _removed = _pdf_blocks(
            [["prescrip-", "tion daily"], ["", "• prescrip-", "tion twice daily"]],
            "ANPP_RCP",
        )
        texts = [block.text for block in blocks]
        self.assertIn("prescription daily", texts)
        self.assertIn("prescription twice daily", texts)

    def test_non_hyphen_wrap_keeps_space(self) -> None:
        blocks: list[Block] = []
        _flush_paragraph(["take one", "tablet daily"], blocks)
        self.assertEqual(blocks[0].text, "take one tablet daily")


def _group(collected_ats: set[str]) -> dict:
    return {
        "source_id": "DAILYMED",
        "document_ids": ["MED001__SRC_DAILYMED__DOC001"],
        "medicine_ids": [],
        "language": {"en"},
        "document_types": {"label"},
        "titles": {"Fixture label"},
        "brand_names": set(),
        "strength_forms": set(),
        "holders": set(),
        "source_urls": {"https://example.invalid/label"},
        "final_urls": set(),
        "collected_ats": collected_ats,
        "publication_dates": set(),
        "publication_dates_raw": set(),
        "sha256s": set(),
        "review_notes": set(),
        "rel_path": "data/raw/fixture/label.pdf",
        "rows": [],
        "warnings": [],
    }


def _settings() -> SimpleNamespace:
    return SimpleNamespace(
        source_info=lambda _sid: {
            "source_name": "DailyMed",
            "authority_level": 3,
            "jurisdiction": "United States",
        },
        drop_line_patterns=(),
        drop_section_codes=frozenset(),
    )


class CleanedAtTest(unittest.TestCase):
    def test_derivation_is_max_collected_at_or_none(self) -> None:
        self.assertEqual(
            deterministic_cleaned_at({"2026-01-01T00:00:00", "2026-02-03T04:05:06"}),
            "2026-02-03T04:05:06",
        )
        self.assertIsNone(deterministic_cleaned_at(set()))
        self.assertIsNone(deterministic_cleaned_at([None, ""]))

    def test_two_builds_stamp_the_same_cleaned_at(self) -> None:
        part = ExtractedPart(
            part_id="label",
            title="Fixture label",
            blocks=[Block("para", "prescription daily")],
            method="fixture",
        )
        group = _group({"2026-01-02T03:04:05"})
        first = build_artifact(group, part, settings=_settings(), medicines_by_id={})
        second = build_artifact(group, part, settings=_settings(), medicines_by_id={})
        self.assertEqual(first["cleaned_at"], "2026-01-02T03:04:05")
        self.assertEqual(first["cleaned_at"], second["cleaned_at"])
        self.assertEqual(first["content_sha256"], second["content_sha256"])

    def test_cleaned_at_is_omitted_without_a_collection_date(self) -> None:
        part = ExtractedPart(
            part_id="label",
            title="Fixture label",
            blocks=[Block("para", "prescription daily")],
            method="fixture",
        )
        artifact = build_artifact(
            _group(set()), part, settings=_settings(), medicines_by_id={}
        )
        self.assertNotIn("cleaned_at", artifact)


class SummaryGeneratedAtTest(unittest.TestCase):
    def test_is_max_collected_at_across_groups_and_artifacts(self) -> None:
        groups = {
            "a": {"collected_ats": {"2026-01-01T00:00:00"}},
            "b": {"collected_ats": {"2026-03-04T05:06:07", "2026-02-01T00:00:00"}},
        }
        artifacts = [{"collected_at": "2026-02-02T00:00:00"}]
        self.assertEqual(
            deterministic_summary_generated_at(groups, artifacts),
            "2026-03-04T05:06:07",
        )

    def test_summary_bytes_are_identical_across_two_runs(self) -> None:
        def build_summary() -> str:
            groups = {"a": {"collected_ats": {"2026-01-02T03:04:05"}}}
            generated_at = deterministic_summary_generated_at(groups)
            summary = {
                "cleaner_version": "fixture",
                **({"generated_at": generated_at} if generated_at else {}),
                "counts": {"clean_documents": 1},
            }
            return json.dumps(summary, ensure_ascii=False, indent=2, default=str)

        self.assertEqual(build_summary(), build_summary())

    def test_omitted_without_any_collection_date(self) -> None:
        self.assertIsNone(deterministic_summary_generated_at({"a": {"collected_ats": set()}}))
        self.assertIsNone(deterministic_summary_generated_at({}))


if __name__ == "__main__":
    unittest.main()
