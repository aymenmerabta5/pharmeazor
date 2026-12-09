#!/usr/bin/env python3
"""Fetch and validate the pinned registry graph artifact from Cloudflare R2.

The reasoning scenarios are verified against one pinned artifact. That artifact
is generated output and is not committed, so this script pulls exactly the one
file the verifier reads from the `cleaning-output` dataset and refuses to
publish it unless its SHA-256 matches the pin recorded in the reasoning
manifest. A wrong or stale object in the bucket can never overwrite a local
artifact: the download lands in a `.part` file and is moved only after the
check.

A download also writes the sibling `manifest.json` that the apply and verify
workers read. That manifest is derived from the validated artifact bytes — the
artifact embeds the build report — so a fresh checkout that never ran the
builder can still apply the pinned graph. `--validate-only` stays read-only and
writes neither file.

Examples::

    python tooling/cleaning-lab/fetch_graph_artifact.py --json
    python tooling/cleaning-lab/fetch_graph_artifact.py --validate-only
    python tooling/cleaning-lab/fetch_graph_artifact.py --expected-sha256 <sha>

The reasoning manifest is the default pin source:
``tooling/rules/eval/reasoning-scenarios/manifest.json``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

LAB_ROOT = Path(__file__).resolve().parent
REPO_ROOT = LAB_ROOT.parents[1]
TOOL_ROOT = LAB_ROOT.parent
if str(TOOL_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOL_ROOT))

from storage_lab.config import ConfigError, parse_env_file, resolve_config  # noqa: E402
from storage_lab.keys import DATASETS_BY_NAME  # noqa: E402
from storage_lab.transfer import (  # noqa: E402
    describe_error,
    make_client,
    sha256_file,
    verify_bucket,
)

DATASET_NAME = "cleaning-output"
ARTIFACT_RELATIVE = "registry-graph/registry-graph.json"
DEFAULT_MANIFEST = REPO_ROOT / "tooling/rules/eval/reasoning-scenarios/manifest.json"
DEFAULT_DEST = REPO_ROOT / "tooling/cleaning-lab/output/registry-graph/registry-graph.json"
STREAM_CHUNK_BYTES = 1 << 20


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Pull the pinned registry graph artifact from R2 and validate it "
            "against the reasoning manifest pin."
        )
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        default=REPO_ROOT / ".env.local",
        help="environment file read by the shared storage module",
    )
    parser.add_argument(
        "--dest",
        type=Path,
        default=DEFAULT_DEST,
        help=f"artifact path (default: {DEFAULT_DEST.relative_to(REPO_ROOT)})",
    )
    parser.add_argument(
        "--manifest",
        type=Path,
        default=DEFAULT_MANIFEST,
        help="reasoning manifest carrying the pin",
    )
    parser.add_argument("--expected-sha256", help="override the pinned SHA-256")
    parser.add_argument("--expected-build-id", help="override the pinned build id")
    parser.add_argument(
        "--prefix",
        help="override the R2 prefix (default: the cleaning-output dataset prefix)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="download even when the local artifact already matches the pin",
    )
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="skip R2 entirely and validate the local artifact",
    )
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    return parser


def _fail(message: str, code: int = 1) -> int:
    print(f"error: {message}", file=sys.stderr)
    return code


def _manifest_pin(path: Path) -> tuple[str | None, str | None]:
    data = json.loads(path.read_text(encoding="utf-8"))
    scenario = data.get("scenario_artifact") if isinstance(data, dict) else None
    if not isinstance(scenario, dict):
        return None, None
    build_id = scenario.get("build_id")
    sha256 = scenario.get("artifact_sha256")
    return (
        build_id if isinstance(build_id, str) and build_id else None,
        sha256 if isinstance(sha256, str) and sha256 else None,
    )


def _artifact_build_id(path: Path) -> str | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    build_id = data.get("buildId") if isinstance(data, dict) else None
    return build_id if isinstance(build_id, str) else None


def _build_manifest(artifact: Path, artifact_sha256: str) -> dict[str, Any]:
    """Derive the apply-worker manifest from a validated artifact.

    The builder writes this manifest next to the artifact at build time. A
    checkout that fetches the pinned artifact never runs the builder, so the
    manifest has to come from the same validated bytes. Every field is copied
    out of the embedded build report; nothing is recomputed or assumed.
    """
    data = json.loads(artifact.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("artifact is not a JSON object")
    report = data.get("report")
    if not isinstance(report, dict):
        raise ValueError("artifact has no build report")
    for field in ("counts", "coverage", "warningCounts", "productScope"):
        if field not in report:
            raise ValueError(f"artifact report has no {field}")
    build_id = data.get("buildId")
    generated_at = data.get("generatedAt")
    if not isinstance(build_id, str) or not build_id:
        raise ValueError("artifact has no buildId")
    if not isinstance(generated_at, str) or not generated_at:
        raise ValueError("artifact has no generatedAt")
    return {
        "schemaVersion": 1,
        "artifact": "registry-graph.json",
        "artifactSha256": artifact_sha256,
        "buildId": build_id,
        "generatedAt": generated_at,
        "counts": report["counts"],
        "coverage": report["coverage"],
        "warningCounts": report["warningCounts"],
        "productScope": report["productScope"],
    }


def _write_build_manifest(artifact: Path, artifact_sha256: str) -> Path:
    """Write `manifest.json` beside the artifact, atomically."""
    manifest = _build_manifest(artifact, artifact_sha256)
    target = artifact.with_name("manifest.json")
    temp = target.with_name(target.name + ".part")
    temp.write_text(f"{json.dumps(manifest, indent=2)}\n", encoding="utf-8")
    os.replace(temp, target)
    return target


def _validate(
    path: Path, expected_sha: str | None, expected_build: str | None
) -> dict[str, Any]:
    if not path.is_file():
        return {
            "ok": False,
            "path": str(path),
            "reason": "artifact not found",
        }
    actual_sha = sha256_file(path)
    actual_build = _artifact_build_id(path)
    problems: list[str] = []
    if expected_sha and actual_sha != expected_sha:
        problems.append(f"sha256 {actual_sha} does not match the pin {expected_sha}")
    if expected_build and actual_build != expected_build:
        problems.append(f"build id {actual_build} does not match the pin {expected_build}")
    return {
        "ok": not problems,
        "path": str(path),
        "bytes": path.stat().st_size,
        "sha256": actual_sha,
        "buildId": actual_build,
        "expected_sha256": expected_sha,
        "expected_build_id": expected_build,
        "problems": problems,
    }


def _download(
    *,
    env_file: Path,
    dest: Path,
    prefix: str,
    expected_sha: str | None,
    expected_build: str | None,
) -> dict[str, Any]:
    assignments = parse_env_file(env_file)
    config = resolve_config(assignments)
    client, _ = make_client(config, workers=1)
    verify_bucket(client, config)

    key = f"{prefix}/{ARTIFACT_RELATIVE}"
    response = client.get_object(Bucket=config.bucket, Key=key)
    body = response["Body"]
    temp = dest.with_name(dest.name + ".part")
    dest.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    size = 0
    try:
        with temp.open("wb") as handle:
            for chunk in iter(lambda: body.read(STREAM_CHUNK_BYTES), b""):
                handle.write(chunk)
                digest.update(chunk)
                size += len(chunk)
            handle.flush()
            os.fsync(handle.fileno())
    finally:
        body.close()

    actual_sha = digest.hexdigest()
    actual_build = _artifact_build_id(temp)
    problems: list[str] = []
    if expected_sha and actual_sha != expected_sha:
        problems.append(f"sha256 {actual_sha} does not match the pin {expected_sha}")
    if expected_build and actual_build != expected_build:
        problems.append(f"build id {actual_build} does not match the pin {expected_build}")
    if problems:
        temp.unlink(missing_ok=True)
        return {
            "ok": False,
            "mode": "pull",
            "bucket": config.bucket,
            "key": key,
            "bytes": size,
            "sha256": actual_sha,
            "buildId": actual_build,
            "expected_sha256": expected_sha,
            "expected_build_id": expected_build,
            "problems": problems,
        }

    os.replace(temp, dest)
    return {
        "ok": True,
        "mode": "pull",
        "bucket": config.bucket,
        "key": key,
        "destination": str(dest),
        "bytes": size,
        "sha256": actual_sha,
        "buildId": actual_build,
        "expected_sha256": expected_sha,
        "expected_build_id": expected_build,
        "problems": [],
    }


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    dest = args.dest.expanduser().resolve()

    expected_sha = args.expected_sha256
    expected_build = args.expected_build_id
    if expected_sha is None or expected_build is None:
        try:
            manifest_build, manifest_sha = _manifest_pin(args.manifest)
        except (OSError, json.JSONDecodeError) as error:
            return _fail(f"cannot read the pin from {args.manifest}: {error}", 2)
        expected_sha = expected_sha or manifest_sha
        expected_build = expected_build or manifest_build
    if not expected_sha and not expected_build:
        return _fail("no pin: pass --expected-sha256 or record one in the manifest", 2)

    if args.validate_only:
        report = _validate(dest, expected_sha, expected_build)
    else:
        local = _validate(dest, expected_sha, expected_build)
        if local["ok"] and not args.force:
            report = {**local, "mode": "skipped", "reason": "local artifact already matches the pin"}
        else:
            prefix = args.prefix or DATASETS_BY_NAME[DATASET_NAME].prefix
            try:
                report = _download(
                    env_file=args.env_file,
                    dest=dest,
                    prefix=prefix,
                    expected_sha=expected_sha,
                    expected_build=expected_build,
                )
            except ConfigError as error:
                return _fail(str(error), 2)
            except Exception as error:  # noqa: BLE001 - translated at the CLI boundary
                return _fail(str(error))

    if not args.validate_only and report["ok"]:
        try:
            manifest_path = _write_build_manifest(dest, str(report["sha256"]))
        except (OSError, ValueError, json.JSONDecodeError) as error:
            return _fail(f"cannot write the build manifest: {error}")
        report["build_manifest"] = str(manifest_path)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    elif report["ok"]:
        detail = report.get("reason") or f"{report.get('bytes')} bytes"
        print(f"ok: {report.get('buildId') or 'artifact'} sha256={report.get('sha256')} ({detail})")
    else:
        print(f"artifact: {report.get('path') or report.get('key')}", file=sys.stderr)
        for problem in report.get("problems", []):
            print(f"  - {problem}", file=sys.stderr)
        if report.get("reason"):
            print(f"  - {report['reason']}", file=sys.stderr)

    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
