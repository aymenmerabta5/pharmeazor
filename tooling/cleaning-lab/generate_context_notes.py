#!/usr/bin/env python3
"""Generate model-written context summaries for chunk batches.

This is the Anthropic-style contextual-retrieval step: every chunk gets a
factual note that situates it inside its whole source document. The note is
prepended before embedding and before BM25 indexing.

Profile honesty: the output uses the `context-summary-v1` profile — the
longer summary-style notes that measured better than the short-note profile
on this corpus (shipped summaries run to ~3,000 characters). That is NOT
Anthropic's 50-100-token / 360-character `context-note-v2.1` budget; the
360-char ceiling is only applied when `--prompt-version context-note-v2.1`
is explicitly selected. Every row carries provenance (`model`,
`prompt_version`/`prompt_profile`, `prompt_sha256`) end-to-end so ingest
can validate and audit new notes instead of trusting anonymous text —
legacy notes without those fields are counted at ingest, not rewritten.

The note pipeline is resumable by design:

- `batch-manifest.json` lists one JSON batch per document (528 documents).
- `out/<artifact>.jsonl` holds the validated notes for that document.
- Existing complete outputs are skipped unless `--force` is passed.
- Every note is validated with the same rules as `validate_notes.py`; invalid
  or missing chunks are retried in a smaller focused request.

The runner only needs an OpenAI-compatible chat endpoint:

    python tooling/cleaning-lab/generate_context_notes.py --dry-run
    python tooling/cleaning-lab/generate_context_notes.py \
        --base-url https://api.groq.com/openai/v1 \
        --api-key "$GROQ_API_KEY" \
        --model openai/gpt-oss-120b \
        --concurrency 6

It never edits the note text. It writes the model output plus its
provenance fields in the same row.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

ROOT_DEFAULT = "tooling/cleaning-lab/output/context/notes-v2"
PROMPT_DEFAULT = "tooling/cleaning-lab/output/context/notes-v2/prompts/context-note-v2.1.md"
# v1 summary profile (see module docstring); v2.1 remains selectable.
PROMPT_PROFILE_DEFAULT = "context-summary-v1"
LEGACY_V2_PROFILE = "context-note-v2.1"
V1_MAX_NOTE_CHARS = 4096
V2_MAX_NOTE_CHARS = 360

ARABIC = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")
LATIN = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿ]")
NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
MARKDOWN = re.compile(r"[\n\r#*|]|(?:^|\s)[-•]\s")
BANNED = (
    "this chunk",
    "the chunk",
    "this passage",
    "the passage",
    "this text",
    "the text",
    "this document",
    "the document",
    "ce fragment",
    "ce passage",
    "ce texte",
    "ce document",
    "cet extrait",
    "هذا المقطع",
    "هذه القطعة",
    "هذا النص",
    "هذه الوثيقة",
    "هذا المستند",
)
FENCE = re.compile(r"^```(?:jsonl|json|text)?\s*|\s*```$", re.MULTILINE)


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not path.is_file():
        return rows
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def sha256_text(text: str) -> str:
    import hashlib

    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def normalize_number(value: str) -> str:
    return value.replace(",", ".")


def document_numbers(text: str) -> set[str]:
    return {normalize_number(value) for value in NUMBER.findall(text)}


def script_of(text: str) -> str:
    arabic = len(ARABIC.findall(text))
    latin = len(LATIN.findall(text))
    if arabic and arabic >= latin:
        return "ar"
    if latin:
        return "latin"
    return "other"


def validate_note(
    note: Any,
    chunk: dict[str, Any],
    known_numbers: set[str],
    language: str,
    profile: str = PROMPT_PROFILE_DEFAULT,
) -> list[str]:
    """Return the validation errors for one note. Mirrors validate_notes.py,
    except the length ceiling is per profile: 360 only for legacy v2.1
    short notes; v1 summaries may be long (sanity ceiling only)."""
    if not isinstance(note, str):
        return ["note is not a string"]
    value = note.strip()
    errors: list[str] = []
    if len(value) < 80:
        # The source validator only warns, but a short note is weak context.
        errors.append(f"note too short ({len(value)} chars < 80)")
    max_chars = V2_MAX_NOTE_CHARS if profile == LEGACY_V2_PROFILE else V1_MAX_NOTE_CHARS
    if len(value) > max_chars:
        errors.append(f"note too long ({len(value)} chars > {max_chars})")
    if MARKDOWN.search(value):
        errors.append("note contains a newline or Markdown")
    lowered = value.lower()
    for phrase in BANNED:
        if phrase in lowered:
            errors.append(f"note contains banned phrase {phrase!r}")
    first = " ".join(str(chunk.get("content", "")).split())[:80].lower()
    if first and first in lowered:
        errors.append("note copies the chunk opening")
    expected = "ar" if language == "ar" else "latin"
    if script_of(value) != expected:
        errors.append(f"note script {script_of(value)} != {expected}")
    for number in NUMBER.findall(value):
        if normalize_number(number) not in known_numbers:
            errors.append(f"number {number!r} is absent from the document")
    return errors


def parse_notes(text: str) -> list[dict[str, Any]]:
    """Parse JSONL or a JSON array from a model response."""
    cleaned = FENCE.sub("", text).strip()
    rows: list[dict[str, Any]] = []
    if cleaned.startswith("["):
        try:
            data = json.loads(cleaned)
            if isinstance(data, list):
                return [row for row in data if isinstance(row, dict)]
        except json.JSONDecodeError:
            pass
    for line in cleaned.splitlines():
        line = line.strip().rstrip(",")
        if not line.startswith("{"):
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(row, dict):
            rows.append(row)
    return rows


def post_chat(
    base_url: str,
    api_key: str,
    model: str,
    messages: list[dict[str, str]],
    max_tokens: int,
    timeout: int,
    retries: int,
) -> str:
    url = base_url.rstrip("/") + "/chat/completions"
    body = {
        "model": model,
        "messages": messages,
        "temperature": 0,
        "max_completion_tokens": max_tokens,
    }
    payload = json.dumps(body).encode("utf-8")
    headers = {
        "authorization": f"Bearer {api_key}",
        "content-type": "application/json",
        "accept": "application/json",
    }
    last_error: Exception | None = None
    for attempt in range(retries + 1):
        request = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                data = json.loads(response.read().decode("utf-8"))
            choices = data.get("choices") or []
            if not choices:
                raise RuntimeError(f"response has no choices: {str(data)[:300]}")
            content = choices[0].get("message", {}).get("content")
            if not isinstance(content, str) or not content.strip():
                raise RuntimeError("response has empty content")
            return content
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "replace")[:500]
            if error.code == 400 and "max_completion_tokens" in detail:
                body.pop("max_completion_tokens", None)
                body["max_tokens"] = max_tokens
                payload = json.dumps(body).encode("utf-8")
            last_error = RuntimeError(f"HTTP {error.code}: {detail}")
            if error.code not in (408, 409, 429, 500, 502, 503, 504):
                break
        except Exception as error:  # noqa: BLE001 - network errors are retried
            last_error = error
        if attempt < retries:
            time.sleep(min(30, 2**attempt))
    raise RuntimeError(str(last_error))


def build_messages(
    prompt: str,
    document: str,
    chunks: list[dict[str, Any]],
    artifact_id: str,
    language: str,
) -> list[dict[str, str]]:
    batch = {
        "artifact_id": artifact_id,
        "language": language,
        "chunks": [
            {
                "chunk_id": chunk.get("chunk_id"),
                "context_key": chunk.get("context_key"),
                "section_code": chunk.get("section_code"),
                "section_path": chunk.get("section_path"),
                "content": chunk.get("content"),
            }
            for chunk in chunks
        ],
    }
    user = (
        "The whole source document and the exact batch of chunks are below.\n\n"
        f"DOCUMENT\n{document}\n\n"
        f"BATCH\n{json.dumps(batch, ensure_ascii=False)}\n\n"
        "Return only the JSONL object lines, one per chunk, exactly in batch order. "
        "No prose, no code fence, no extra keys."
    )
    return [
        {"role": "system", "content": prompt},
        {"role": "user", "content": user},
    ]


def process_batch(
    entry: dict[str, Any],
    root: Path,
    prompt: str,
    args: argparse.Namespace,
) -> dict[str, Any]:
    artifact = entry["artifact_id"]
    output = root / "out" / f"{artifact}.jsonl"
    batch = json.loads((Path.cwd() / entry["batch"]).read_text(encoding="utf-8"))
    chunks = batch["chunks"]
    language = batch.get("language") or entry.get("language") or "fr"
    document = (Path.cwd() / batch["document_path"]).read_text(encoding="utf-8")
    known = document_numbers(document)

    profile = getattr(args, "prompt_version", PROMPT_PROFILE_DEFAULT)
    prompt_sha256 = getattr(args, "prompt_sha256", "")
    if output.is_file() and not args.force:
        existing = {row.get("context_key"): row for row in read_jsonl(output)}
        complete = True
        for chunk in chunks:
            row = existing.get(chunk["context_key"])
            note = row.get("note") if row else None
            # A legacy row without matching provenance is not complete under
            # the current profile: regenerate so the file carries fields.
            provenanced = bool(
                row
                and row.get("model") == args.model
                and (row.get("prompt_version") or row.get("prompt_profile")) == profile
                and row.get("prompt_sha256") == prompt_sha256
            )
            if (
                note is None
                or not provenanced
                or validate_note(note, chunk, known, language, profile)
            ):
                complete = False
                break
        if complete:
            return {"artifact": artifact, "status": "skipped", "notes": len(chunks)}

    by_key = {chunk["context_key"]: chunk for chunk in chunks}
    valid: dict[str, str] = {}
    errors: dict[str, list[str]] = {}
    pending = list(chunks)

    for attempt in range(args.retries + 1):
        if not pending:
            break
        messages = build_messages(prompt, document, pending, artifact, language)
        try:
            response = post_chat(
                args.base_url,
                args.api_key,
                args.model,
                messages,
                args.max_tokens,
                args.timeout,
                args.retries,
            )
        except Exception as error:  # noqa: BLE001 - report and continue other batches
            return {
                "artifact": artifact,
                "status": "request_failed",
                "error": str(error),
                "notes": len(valid),
                "pending": len(pending),
            }
        rows = parse_notes(response)
        seen: set[str] = set()
        for row in rows:
            key = row.get("context_key")
            if key not in by_key or key in seen:
                continue
            seen.add(key)
            chunk = by_key[key]
            if row.get("chunk_id") is not None and row["chunk_id"] != chunk["chunk_id"]:
                continue
            note = row.get("note")
            note_errors = validate_note(note, chunk, known, language, profile)
            if note_errors:
                errors[key] = note_errors
                continue
            valid[key] = str(note).strip()
            errors.pop(key, None)
        pending = [chunk for chunk in chunks if chunk["context_key"] not in valid]
        if pending and attempt < args.retries:
            time.sleep(min(10, attempt + 1))

    if pending:
        return {
            "artifact": artifact,
            "status": "incomplete",
            "notes": len(valid),
            "pending": len(pending),
            "pending_ids": [chunk["chunk_id"] for chunk in pending[:5]],
            "errors": {key: value for key, value in list(errors.items())[:5]},
        }

    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".jsonl.tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as handle:
        for chunk in chunks:
            handle.write(
                json.dumps(
                    {
                        "context_key": chunk["context_key"],
                        "chunk_id": chunk["chunk_id"],
                        "note": valid[chunk["context_key"]],
                        "model": args.model,
                        "prompt_version": profile,
                        "prompt_profile": profile,
                        "prompt_sha256": prompt_sha256,
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
    temporary.replace(output)
    return {"artifact": artifact, "status": "written", "notes": len(chunks)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=ROOT_DEFAULT)
    parser.add_argument("--prompt", default=PROMPT_DEFAULT)
    parser.add_argument("--model", default=os.environ.get("CONTEXT_NOTE_MODEL", "openai/gpt-oss-120b"))
    parser.add_argument(
        "--prompt-version",
        default=PROMPT_PROFILE_DEFAULT,
        help="prompt profile recorded on every note (default context-summary-v1)",
    )
    parser.add_argument("--base-url", default=os.environ.get("GROQ_BASE_URL", "https://api.groq.com/openai/v1"))
    parser.add_argument("--api-key", default=os.environ.get("GROQ_API_KEY", ""))
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--retries", type=int, default=3)
    parser.add_argument("--timeout", type=int, default=300)
    parser.add_argument("--max-tokens", type=int, default=8192)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--artifact", action="append", default=[])
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    root = Path.cwd() / args.root
    manifest = json.loads((root / "batch-manifest.json").read_text(encoding="utf-8"))
    prompt = (Path.cwd() / args.prompt).read_text(encoding="utf-8")
    args.prompt_sha256 = sha256_text(prompt)
    selected = set(args.artifact)
    entries = [row for row in manifest if not selected or row["artifact_id"] in selected]
    if args.limit:
        entries = entries[: args.limit]

    if args.dry_run:
        missing = [row for row in entries if not (root / "out" / f"{row['artifact_id']}.jsonl").is_file()]
        total = sum(row["chunks"] for row in entries)
        print(
            json.dumps(
                {
                    "batches": len(entries),
                    "chunks": total,
                    "missing_batches": len(missing),
                    "prompt_sha256": args.prompt_sha256,
                    "prompt_version": args.prompt_version,
                    "prompt_profile": args.prompt_version,
                    "model": args.model,
                    "base_url": args.base_url,
                    "concurrency": args.concurrency,
                    "has_api_key": bool(args.api_key),
                },
                indent=2,
            )
        )
        return

    if not args.api_key:
        raise SystemExit("missing --api-key or GROQ_API_KEY")

    started = time.time()
    results: list[dict[str, Any]] = []
    failures = 0
    with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        futures = {
            pool.submit(process_batch, entry, root, prompt, args): entry for entry in entries
        }
        for completed, future in enumerate(as_completed(futures), start=1):
            try:
                result = future.result()
            except Exception as error:  # noqa: BLE001 - keep the run alive
                result = {
                    "artifact": futures[future]["artifact_id"],
                    "status": "failed",
                    "error": str(error),
                }
            results.append(result)
            if result.get("status") not in ("written", "skipped"):
                failures += 1
            if completed % 10 == 0 or completed == len(entries):
                print(
                    json.dumps(
                        {
                            "completed": completed,
                            "total": len(entries),
                            "failures": failures,
                            "elapsed_s": round(time.time() - started, 1),
                        }
                    ),
                    flush=True,
                )

    written = sum(1 for row in results if row.get("status") == "written")
    skipped = sum(1 for row in results if row.get("status") == "skipped")
    print(
        json.dumps(
            {
                "batches": len(entries),
                "written": written,
                "skipped": skipped,
                "failures": failures,
                "elapsed_s": round(time.time() - started, 1),
                "failed": [row for row in results if row.get("status") not in ("written", "skipped")][:20],
            },
            indent=2,
        )
    )
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
