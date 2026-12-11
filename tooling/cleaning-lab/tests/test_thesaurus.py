"""Parser checks for the ANSM Thesaurus slice.

The fixtures are real excerpts of the official ANSM PDFs (September 2023
edition), not hand-written samples, so a change in the parser is measured
against the published format. See `fixtures/thesaurus/README.md`.
"""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

PARSER = Path(__file__).resolve().parents[1] / "thesaurus.py"
SPEC = importlib.util.spec_from_file_location("thesaurus", PARSER)
if SPEC is None or SPEC.loader is None:  # pragma: no cover - import guard
    raise RuntimeError(f"cannot load {PARSER}")
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "thesaurus"


def read(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


class LevelTests(unittest.TestCase):
    def test_four_constraint_levels(self) -> None:
        cases = {
            "Contre-indication": "contre_indication",
            "Association DECONSEILLEE": "association_deconseillee",
            "Précaution d'emploi": "precaution_emploi",
            "A prendre en compte": "a_prendre_en_compte",
        }
        for line, expected in cases.items():
            with self.subTest(line=line):
                levels = MODULE.match_levels(line)
                self.assertEqual([level["severity"] for level in levels], [expected])

    def test_abbreviated_combined_levels(self) -> None:
        levels = MODULE.match_levels("CI - ASDEC - APEC")
        self.assertEqual(
            [level["severity"] for level in levels],
            ["contre_indication", "association_deconseillee", "a_prendre_en_compte"],
        )

    def test_qualified_level_keeps_its_detail(self) -> None:
        levels = MODULE.match_levels("Contre-indication : avec les macrolides")
        self.assertEqual(levels[0]["severity"], "contre_indication")
        self.assertEqual(levels[0]["detail"], "avec les macrolides")

    def test_risk_prose_is_not_a_level(self) -> None:
        self.assertEqual(
            MODULE.match_levels(
                "A prendre en compte la longue demi-vie de l'amiodarone chez les patients âgés"
            ),
            [],
        )


class ClassIndexTests(unittest.TestCase):
    def test_members_are_split_with_parentheses_intact(self) -> None:
        classes = MODULE.parse_class_index(read("classes-excerpt.txt"))
        by_norm = {entry["norm"]: entry for entry in classes}
        ains = [MODULE.fold_text(member) for member in by_norm["ANTI-INFLAMMATOIRES NON STEROIDIENS"]["members"]]
        self.assertIn("IBUPROFENE", ains)
        avk = [MODULE.fold_text(member) for member in by_norm["ANTIVITAMINES K"]["members"]]
        self.assertEqual(avk, ["ACENOCOUMAROL", "FLUINDIONE", "WARFARINE"])


class SubstanceIndexTests(unittest.TestCase):
    def test_substance_names_come_from_the_status_line(self) -> None:
        self.assertEqual(
            MODULE.parse_substance_index(read("substances-excerpt.txt")),
            ["allopurinol", "flucloxacilline"],
        )


class ReferentialTests(unittest.TestCase):
    def setUp(self) -> None:
        classes = MODULE.parse_class_index(read("classes-excerpt.txt"))
        self.class_norms = {entry["norm"] for entry in classes}
        self.raw = MODULE.parse_referential(
            read("referential-excerpt.txt"), self.class_norms, {"PARACETAMOL"}
        )
        self.entries, self.skipped = MODULE.merge_mirror_entries(self.raw)

    def test_every_partner_line_belongs_to_a_protagonist(self) -> None:
        self.assertEqual(len(self.raw), 8)

    def test_mirrored_entries_merge_into_one_pair(self) -> None:
        self.assertEqual(self.skipped, 0)
        self.assertEqual(len(self.entries), 7)
        keys = {entry["pair_key"] for entry in self.entries}
        self.assertIn("ANTIVITAMINES K|PARACETAMOL", keys)

    def test_merged_pair_keeps_level_and_risk_text(self) -> None:
        pair = next(
            entry for entry in self.entries if entry["pair_key"] == "ANTIVITAMINES K|PARACETAMOL"
        )
        self.assertEqual(pair["severity"], "precaution_emploi")
        self.assertEqual(pair["severity_rank"], 3)
        self.assertEqual(pair["severity_labels"], ["Précaution d'emploi"])
        self.assertIn("4 g/j", pair["risk_text"])
        self.assertEqual(pair["a"]["kind"], "class")
        self.assertEqual(pair["b"]["kind"], "substance")

    def test_page_numbers_do_not_leak_into_risk_text(self) -> None:
        for entry in self.entries:
            self.assertNotIn("29", entry["risk_text"].split())

    def test_merged_pair_keeps_its_source_pages(self) -> None:
        for entry in self.entries:
            pages = entry["pages"]
            self.assertTrue(pages)
            self.assertTrue(all(isinstance(page, int) and page > 0 for page in pages))
            self.assertEqual(pages, sorted(set(pages)))


if __name__ == "__main__":
    unittest.main()
