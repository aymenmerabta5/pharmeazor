#!/usr/bin/env python3
"""Parse the ANSM Thesaurus of drug interactions into structured JSONL.

The Thesaurus is a French institutional reference (ANSM). It is a *foreign*
source: it supplements the Algerian SmPC and never replaces it. This parser is
offline and deterministic; it reads the text of the official PDFs, extracts the
interaction pairs with their severity level and risk text, and writes:

  thesaurus-interactions.jsonl  one row per unique pair (mirrors merged)
  thesaurus-classes.jsonl       one row per (substance, therapeutic class)
  thesaurus-manifest.json      input hashes, counts and parser version

Usage:
  python thesaurus.py \
    --referential <thesaurus.pdf|txt> \
    --class-index <index-classes.pdf|txt> \
    --out output/structured/thesaurus

The referential is a text layer, not OCR: every value comes from the published
PDF. Entries whose severity level cannot be read are counted in the manifest
and skipped rather than guessed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

PARSER_VERSION = "thesaurus-parser-v1"
EDITION = "2023-09"
SOURCE_ID = "ANSM_THESAURUS"
REFERENTIAL_URL = (
    "https://ansm.sante.fr/uploads/2024/06/07/"
    "20230915-thesaurus-interactions-medicamenteuses-septembre-2023.pdf"
)
CLASS_INDEX_URL = (
    "https://ansm.sante.fr/uploads/2023/09/15/"
    "20230915-thesaurus-index-des-classes-septembre-2023.pdf"
)
SUBSTANCE_INDEX_URL = (
    "https://ansm.sante.fr/uploads/2023/09/15/"
    "20230915-thesaurus-index-des-substances-septembre-2023.pdf"
)

# ANSM's four constraint levels, most severe first. The rank is used for
# ordering and for "most severe wins" when one entry carries several levels.
LEVELS = (
    ("contre_indication", 1, "Contre-indication"),
    ("association_deconseillee", 2, "Association déconseillée"),
    ("precaution_emploi", 3, "Précaution d'emploi"),
    ("a_prendre_en_compte", 4, "À prendre en compte"),
)
LEVEL_RANK = {code: rank for code, rank, _ in LEVELS}
LEVEL_LABEL = {code: label for code, _, label in LEVELS}
ABBREVIATIONS = {
    "CI": "contre_indication",
    "ASDEC": "association_deconseillee",
    "PE": "precaution_emploi",
    "APEC": "a_prendre_en_compte",
}

_TRANSLATION = str.maketrans(
    {
        "\u2019": "'",
        "\u2018": "'",
        "\u2013": "-",
        "\u2014": "-",
        "\u00a0": " ",
    }
)


def fold_text(value: str) -> str:
    """Accent-, case- and whitespace-insensitive form used for every key."""
    text = value.translate(_TRANSLATION)
    text = unicodedata.normalize("NFD", text)
    text = "".join(char for char in text if unicodedata.category(char) != "Mn")
    return re.sub(r"\s+", " ", text.upper()).strip()


_LEVEL_FOLDS = [(code, fold_text(label)) for code, _, label in LEVELS]

_PAGE_FURNITURE = re.compile(
    r"^(?:ANSM\b|THESAURUS\b|DES INTERACTIONS\b|SEPTEMBRE\b|Page \d+|MISE A JOUR\b)",
    re.IGNORECASE,
)


def _is_furniture(line: str) -> bool:
    stripped = line.strip()
    if not stripped or stripped.isdigit():
        return True
    return bool(_PAGE_FURNITURE.match(stripped))


def match_levels(line: str) -> list[dict[str, str]]:
    """Read one line as a severity label, if it is one.

    Returns every level found: an entry may carry several (`CI - ASDEC`, or a
    `Contre-indication :` block followed by an `Association déconseillée :`
    block). `detail` keeps any qualifier after the label.
    """
    folded = fold_text(line)
    if not folded:
        return []

    tokens = [token for token in re.split(r"[\s\-/]+", folded) if token]
    if tokens and all(token in ABBREVIATIONS for token in tokens):
        return [
            {"severity": ABBREVIATIONS[token], "detail": ""}
            for token in tokens
        ]

    for code, label in _LEVEL_FOLDS:
        if folded == label:
            return [{"severity": code, "detail": ""}]
        for separator in (":", " :"):
            if folded.startswith(label + separator):
                detail = line.strip()[len(label) :].lstrip(" :")
                return [{"severity": code, "detail": detail.strip()}]
        if folded.startswith(label + " AVEC"):
            return [{"severity": code, "detail": line.strip()}]
    return []


def _clean_label(line: str) -> str:
    return re.sub(r"\s+", " ", line).strip()


def _split_members(payload: str) -> list[str]:
    """Split a comma-separated list without breaking parentheses."""
    members: list[str] = []
    depth = 0
    current: list[str] = []
    for char in payload:
        if char == "(":
            depth += 1
        elif char == ")":
            depth = max(0, depth - 1)
        if char == "," and depth == 0:
            member = "".join(current).strip()
            if member:
                members.append(member)
            current = []
            continue
        current.append(char)
    member = "".join(current).strip()
    if member:
        members.append(member)
    return members


def parse_class_index(text: str) -> list[dict[str, object]]:
    """Parse the ANSM class index into `{label, norm, members}` records.

    A class name is the line immediately followed by the member list, which
    opens with `(`. The list may wrap over several lines and the PDF text layer
    sometimes drops the closing parenthesis, so a list ends at the next class
    name rather than at `)`.
    """
    lines = [line.strip() for line in text.splitlines() if not _is_furniture(line)]
    starts = [
        position
        for position in range(len(lines) - 1)
        if lines[position + 1].startswith("(")
    ]
    classes: list[dict[str, object]] = []
    for order, start in enumerate(starts):
        end = starts[order + 1] if order + 1 < len(starts) else len(lines)
        payload = " ".join(lines[start + 1 : end]).strip()
        if payload.startswith("("):
            payload = payload[1:]
        if payload.endswith(")"):
            payload = payload[:-1]
        label = _clean_label(lines[start])
        classes.append(
            {
                "label": label,
                "norm": fold_text(label),
                "members": _split_members(payload),
            }
        )
    return classes


def parse_substance_index(text: str) -> list[str]:
    """Read the substance names from the ANSM substance index.

    Every entry is a name followed by a status line (`Voir : ...` or
    `Interactions en propre...`), so the following line identifies the name even
    when the class list wraps.
    """
    lines = [line.strip() for line in text.splitlines() if not _is_furniture(line)]
    names: list[str] = []
    for position in range(len(lines) - 1):
        following = lines[position + 1]
        if following.startswith("Voir :") or following.startswith("Interactions en propre"):
            names.append(lines[position])
    return names


def _merge_levels(
    left: list[dict[str, str]], right: list[dict[str, str]]
) -> list[dict[str, str]]:
    merged: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for level in [*left, *right]:
        key = (level["severity"], level["detail"])
        if key in seen:
            continue
        seen.add(key)
        merged.append(level)
    return merged


def _better_text(left: str, right: str) -> str:
    """Keep the more informative of two mirror texts."""
    if len(right) > len(left):
        return right
    return left


def merge_mirror_entries(
    raw: list[dict[str, object]],
) -> tuple[list[dict[str, object]], int]:
    """Merge the Thesaurus's mirrored `A + B` / `B + A` entries.

    Returns the merged entries and the number skipped because their severity
    level could not be read.
    """
    merged: dict[str, dict[str, object]] = {}
    skipped_unknown = 0
    for entry in raw:
        first = entry["protagonist"]
        second = entry["partner"]
        assert isinstance(first, dict) and isinstance(second, dict)
        first_norm = str(first["norm"])
        second_norm = str(second["norm"])
        if not first_norm or not second_norm or first_norm == second_norm:
            continue

        levels = _merge_levels(
            list(entry["levels"]),  # type: ignore[arg-type]
            [],
        )
        if not levels:
            skipped_unknown += 1
            continue

        if first_norm < second_norm:
            low, high = first, second
        else:
            low, high = second, first
        key = f"{low['norm']}|{high['norm']}"

        existing = merged.get(key)
        text = _clean_label(" ".join(entry["text"]))  # type: ignore[arg-type]
        pages = list(entry["pages"])  # type: ignore[arg-type]
        if existing is None:
            merged[key] = {
                "pair_key": key,
                "a": {"label": low["label"], "norm": low["norm"], "kind": low["kind"]},
                "b": {"label": high["label"], "norm": high["norm"], "kind": high["kind"]},
                "levels": levels,
                "risk_text": text,
                "pages": pages,
            }
            continue

        existing["levels"] = _merge_levels(existing["levels"], levels)  # type: ignore[arg-type]
        existing["risk_text"] = _better_text(str(existing["risk_text"]), text)
        existing["pages"] = sorted({*existing["pages"], *pages})  # type: ignore[arg-type]

    entries = []
    for value in merged.values():
        levels = value["levels"]
        assert isinstance(levels, list)
        severity = min(levels, key=lambda level: LEVEL_RANK[level["severity"]])["severity"]
        entries.append(
            {
                **value,
                "severity": severity,
                "severity_rank": LEVEL_RANK[severity],
                "severity_labels": sorted(
                    {LEVEL_LABEL[level["severity"]] for level in levels}
                ),
            }
        )
    entries.sort(key=lambda entry: (entry["severity_rank"], entry["pair_key"]))
    return entries, skipped_unknown


def parse_referential(
    text: str,
    class_norms: set[str],
    substance_norms: set[str],
) -> list[dict[str, object]]:
    """Parse the Thesaurus referential into raw (unmerged) entries."""
    raw: list[dict[str, object]] = []
    protagonist: dict[str, str] | None = None
    partner: dict[str, object] | None = None
    page = 0

    def flush() -> None:
        nonlocal partner
        if protagonist is not None and partner is not None:
            raw.append(
                {
                    "protagonist": protagonist,
                    "partner": partner,
                    "levels": partner["levels"],
                    "text": partner["text"],
                    "pages": partner["pages"],
                }
            )
        partner = None

    for page_text in text.split("\f"):
        page += 1
        for line in page_text.splitlines():
            stripped = line.strip()
            if _is_furniture(stripped):
                continue
            folded = fold_text(stripped)
            levels = match_levels(stripped)

            if (
                not stripped.startswith("+")
                and not levels
                and (folded in class_norms or folded in substance_norms)
            ):
                flush()
                protagonist = {
                    "label": _clean_label(stripped),
                    "norm": folded,
                    "kind": "class" if folded in class_norms else "substance",
                }
                continue

            if stripped.startswith("+"):
                flush()
                label = _clean_label(stripped[1:])
                partner = {
                    "label": label,
                    "norm": fold_text(label),
                    "kind": "class" if fold_text(label) in class_norms else "substance",
                    "levels": [],
                    "text": [],
                    "pages": [page],
                }
                continue

            if partner is None:
                continue
            if levels:
                partner["levels"].extend(levels)  # type: ignore[union-attr]
                continue
            if folded.startswith("VOIR AUSSI") or folded.startswith("VOIR :"):
                continue
            partner["text"].append(stripped)  # type: ignore[union-attr]

    flush()
    return raw


def read_text(path: Path) -> str:
    """Read a PDF text layer (via pymupdf) or a plain text file."""
    if path.suffix.lower() != ".pdf":
        return path.read_text(encoding="utf-8")
    import pymupdf  # imported lazily: the parser itself has no dependency

    with pymupdf.open(path) as document:
        return "\f".join(page.get_text() for page in document)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def build(
    referential: Path,
    class_index: Path,
    substance_index: Path,
    out_dir: Path,
) -> dict[str, object]:
    referential_text = read_text(referential)
    class_text = read_text(class_index)
    substance_text = read_text(substance_index)

    classes = parse_class_index(class_text)
    class_norms = {str(entry["norm"]) for entry in classes}
    substances = parse_substance_index(substance_text)
    substance_norms = {fold_text(name) for name in substances}

    plus_lines = sum(
        1
        for line in referential_text.splitlines()
        if line.strip().startswith("+ ") and not _is_furniture(line)
    )
    raw = parse_referential(referential_text, class_norms, substance_norms)
    entries, skipped_unknown = merge_mirror_entries(raw)

    class_rows: list[dict[str, str]] = []
    seen_classes: set[tuple[str, str]] = set()
    for entry in classes:
        class_label = str(entry["label"])
        class_norm = str(entry["norm"])
        for member in entry["members"]:  # type: ignore[union-attr]
            member_norm = fold_text(member)
            if not member_norm:
                continue
            key = (member_norm, class_norm)
            if key in seen_classes:
                continue
            seen_classes.add(key)
            class_rows.append(
                {
                    "substance": member,
                    "substance_norm": member_norm,
                    "class_label": class_label,
                    "class_norm": class_norm,
                }
            )
    class_rows.sort(key=lambda row: (row["substance_norm"], row["class_norm"]))

    out_dir.mkdir(parents=True, exist_ok=True)
    interactions_path = out_dir / "thesaurus-interactions.jsonl"
    classes_path = out_dir / "thesaurus-classes.jsonl"
    manifest_path = out_dir / "thesaurus-manifest.json"

    with interactions_path.open("w", encoding="utf-8", newline="\n") as handle:
        for entry in entries:
            record = {
                **entry,
                "source_id": SOURCE_ID,
                "source_url": REFERENTIAL_URL,
                "edition": EDITION,
            }
            handle.write(json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n")

    with classes_path.open("w", encoding="utf-8", newline="\n") as handle:
        for row in class_rows:
            handle.write(
                json.dumps({**row, "source_id": SOURCE_ID}, ensure_ascii=False, sort_keys=True)
                + "\n"
            )

    manifest = {
        "parser_version": PARSER_VERSION,
        "source_id": SOURCE_ID,
        "edition": EDITION,
        "source_url": REFERENTIAL_URL,
        "class_index_url": CLASS_INDEX_URL,
        "substance_index_url": SUBSTANCE_INDEX_URL,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "inputs": {
            "referential": {"name": referential.name, "sha256": sha256(referential)},
            "class_index": {"name": class_index.name, "sha256": sha256(class_index)},
            "substance_index": {
                "name": substance_index.name,
                "sha256": sha256(substance_index),
            },
        },
        "counts": {
            "partner_lines": plus_lines,
            "raw_entries": len(raw),
            "orphan_entries": plus_lines - len(raw),
            "unique_pairs": len(entries),
            "skipped_unknown_level": skipped_unknown,
            "classes": len(classes),
            "class_memberships": len(class_rows),
            "substances": len(substances),
        },
        "outputs": {
            "interactions": interactions_path.name,
            "classes": classes_path.name,
        },
    }
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--referential", required=True, type=Path)
    parser.add_argument("--class-index", required=True, type=Path)
    parser.add_argument("--substance-index", required=True, type=Path)
    parser.add_argument("--out", type=Path, default=Path("output/structured/thesaurus"))
    args = parser.parse_args()
    manifest = build(args.referential, args.class_index, args.substance_index, args.out)
    print(json.dumps(manifest["counts"], indent=2))


if __name__ == "__main__":
    main()
