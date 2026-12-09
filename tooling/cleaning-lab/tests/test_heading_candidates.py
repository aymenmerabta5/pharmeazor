"""Regression checks for the PDF heading detector.

DailyMed PDFs wrap body cross-references onto their own line. The extractor
used to accept those tails as section headings, which then emitted Markdown
headings in the middle of a sentence and split one sentence across chunks.
These tests pin the accepted and rejected shapes.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
if str(BASE) not in sys.path:
    sys.path.insert(0, str(BASE))

from pipeline.extractors import _heading_candidate  # noqa: E402


class HeadingCandidateTest(unittest.TestCase):
    def test_rejects_body_cross_reference_tails(self) -> None:
        for line in (
            "Precautions (5.4)]",
            "Warnings and Precautions (5.4)]",
            "Clinical Studies (14.1)]:",
            "Pharmacokinetics (12.3)] . Monitoring of",
            "Contraindications (4.2)]",
        ):
            with self.subTest(line=line):
                self.assertFalse(_heading_candidate(line)[0])

    def test_rejects_lowercase_sentence_fragments(self) -> None:
        for line in (
            "interactions of clarithromycin with",
            "adverse reactions. If concomitant use",
            "indications:",
            "overdose-related",
        ):
            with self.subTest(line=line):
                self.assertFalse(_heading_candidate(line)[0])

    def test_keeps_numbered_headings_that_wrap(self) -> None:
        for line in (
            "5.16 Potential Risks with Concomitant Use of Drugs Metabolized by",
            "14.6 Cardiovascular Outcomes Trial: Prospective Randomized Evaluation of",
            "10.7 Patients With",
        ):
            with self.subTest(line=line):
                is_heading, _level, _code, _display = _heading_candidate(line)
                self.assertTrue(is_heading)

    def test_keeps_uppercase_boxed_warning_that_wraps(self) -> None:
        self.assertTrue(
            _heading_candidate("WARNING: RISK OF SERIOUS CARDIOVASCULAR AND")[0]
        )

    def test_keeps_plain_section_headings(self) -> None:
        for line in ("4.1 Indications thérapeutiques", "DRUG INTERACTIONS"):
            with self.subTest(line=line):
                self.assertTrue(_heading_candidate(line)[0])


if __name__ == "__main__":
    unittest.main()
