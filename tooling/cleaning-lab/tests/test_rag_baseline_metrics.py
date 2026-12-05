"""Parity checks for the offline retrieval metrics.

The benchmark gate (`packages/benchmark/src/retrieval/metrics.ts`) and the
offline lexical baseline (`tooling/cleaning-lab/eval/evaluate_rag_baseline.py`)
implement the same recall/precision/MRR/nDCG formulas in different languages.
These tests pin both implementations to one hand-computed fixture so the two
ports cannot drift silently.

The expected numbers mirror `packages/benchmark/tests/retrieval/gate.test.ts`:

* Q-1 retrieves ``c1 c2 c3`` with gold ``c1 c9``
* Q-2 retrieves ``x c4`` with gold ``c4``
"""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

EVALUATOR = (
    Path(__file__).resolve().parents[1] / "eval" / "evaluate_rag_baseline.py"
)
SPEC = importlib.util.spec_from_file_location("evaluate_rag_baseline", EVALUATOR)
if SPEC is None or SPEC.loader is None:  # pragma: no cover - import guard
    raise RuntimeError(f"cannot load {EVALUATOR}")
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


class MetricParityTest(unittest.TestCase):
    def test_gate_fixture_matches_the_typescript_values(self) -> None:
        # Q-1: one of two gold chunks at rank 1.
        q1_relevance = [1, 0, 0]
        q1_gold = 2
        # Q-2: the only gold chunk at rank 2.
        q2_relevance = [0, 1]
        q2_gold = 1

        self.assertAlmostEqual(MODULE.recall_at(q1_relevance, q1_gold, 1), 0.5)
        self.assertAlmostEqual(MODULE.recall_at(q2_relevance, q2_gold, 1), 0.0)
        self.assertAlmostEqual(
            MODULE.mean(
                [
                    MODULE.recall_at(q1_relevance, q1_gold, 1),
                    MODULE.recall_at(q2_relevance, q2_gold, 1),
                ]
            ),
            0.25,
        )
        self.assertAlmostEqual(
            MODULE.mean(
                [
                    MODULE.recall_at(q1_relevance, q1_gold, 5),
                    MODULE.recall_at(q2_relevance, q2_gold, 5),
                ]
            ),
            0.75,
        )
        self.assertAlmostEqual(
            MODULE.mean(
                [
                    MODULE.precision_at(q1_relevance, 5),
                    MODULE.precision_at(q2_relevance, 5),
                ]
            ),
            0.2,
        )
        self.assertAlmostEqual(
            MODULE.mean(
                [
                    MODULE.reciprocal_rank(q1_relevance, 10),
                    MODULE.reciprocal_rank(q2_relevance, 10),
                ]
            ),
            0.75,
        )
        self.assertAlmostEqual(
            MODULE.mean(
                [
                    MODULE.ndcg_at(q1_relevance, q1_gold, 10),
                    MODULE.ndcg_at(q2_relevance, q2_gold, 10),
                ]
            ),
            0.6220,
            places=4,
        )

    def test_ndcg_scores_the_retrieved_rank_not_the_hit_index(self) -> None:
        # One relevant passage at rank 2: (1 / log2(3)) / (1 / log2(2)).
        self.assertAlmostEqual(MODULE.ndcg_at([0, 1], 1, 10), 0.6309, places=4)

    def test_empty_gold_never_divides_by_zero(self) -> None:
        self.assertEqual(MODULE.recall_at([1, 0], 0, 10), 0.0)
        self.assertEqual(MODULE.ndcg_at([1, 0], 0, 10), 0.0)


if __name__ == "__main__":
    unittest.main()
