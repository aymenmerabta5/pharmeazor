"""Checks for the pinned-artifact fetch helper.

A checkout that fetches the pinned graph never runs the builder, so the fetch
script has to derive the apply worker's `manifest.json` from the validated
artifact bytes. These tests pin that derivation to the builder's manifest shape
and prove it refuses an artifact that cannot fully describe itself.
"""

from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

FETCHER = Path(__file__).resolve().parents[1] / "fetch_graph_artifact.py"
SPEC = importlib.util.spec_from_file_location("fetch_graph_artifact", FETCHER)
if SPEC is None or SPEC.loader is None:  # pragma: no cover - import guard
    raise RuntimeError(f"cannot load {FETCHER}")
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


def artifact(*, report: dict | None = None, build_id: str = "b" * 64) -> dict:
    return {
        "schemaVersion": "kg-v1",
        "buildId": build_id,
        "generatedAt": "2026-12-09T17:12:21.105Z",
        "report": report
        if report is not None
        else {
            "counts": {"nodes": {"Document": 406}, "edges": {"PUBLISHED_BY": 406}},
            "coverage": {"productsWithSubstance": 2101},
            "warningCounts": {"product-class-dci-mismatch": 557},
            "productScope": "in_scope",
        },
        "nodes": [],
        "edges": [],
    }


class BuildManifestTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "registry-graph.json"

    def write(self, data: dict) -> None:
        self.path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    def test_derives_the_builder_manifest_shape(self) -> None:
        self.write(artifact())
        manifest = MODULE._build_manifest(self.path, "a" * 64)
        self.assertEqual(
            list(manifest),
            [
                "schemaVersion",
                "artifact",
                "artifactSha256",
                "buildId",
                "generatedAt",
                "counts",
                "coverage",
                "warningCounts",
                "productScope",
            ],
        )
        self.assertEqual(manifest["schemaVersion"], 1)
        self.assertEqual(manifest["artifact"], "registry-graph.json")
        self.assertEqual(manifest["artifactSha256"], "a" * 64)
        self.assertEqual(manifest["buildId"], "b" * 64)
        self.assertEqual(manifest["generatedAt"], "2026-12-09T17:12:21.105Z")
        self.assertEqual(manifest["productScope"], "in_scope")
        self.assertEqual(manifest["counts"]["nodes"]["Document"], 406)
        self.assertEqual(manifest["warningCounts"]["product-class-dci-mismatch"], 557)
        self.assertEqual(manifest["coverage"]["productsWithSubstance"], 2101)

    def test_writes_the_manifest_beside_the_artifact(self) -> None:
        self.write(artifact())
        target = MODULE._write_build_manifest(self.path, "a" * 64)
        self.assertEqual(target, self.path.with_name("manifest.json"))
        written = json.loads(target.read_text(encoding="utf-8"))
        self.assertEqual(written["artifactSha256"], "a" * 64)
        self.assertEqual(written["buildId"], "b" * 64)
        self.assertFalse(target.with_name("manifest.json.part").exists())

    def test_refuses_an_incomplete_report(self) -> None:
        self.write(artifact(report={"counts": {}, "coverage": {}}))
        with self.assertRaisesRegex(ValueError, "no warningCounts"):
            MODULE._build_manifest(self.path, "a" * 64)

    def test_refuses_an_artifact_without_a_build_id(self) -> None:
        data = artifact()
        del data["buildId"]
        self.write(data)
        with self.assertRaisesRegex(ValueError, "no buildId"):
            MODULE._build_manifest(self.path, "a" * 64)


if __name__ == "__main__":
    unittest.main()
