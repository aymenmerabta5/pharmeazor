"""Build the committed 20-notice extraction-evaluation sample.

The sample is drawn from the cleaned corpus (``cleaning-lab/output``) and is
scored by ``collection-lab``'s ``extract-eval`` command.  Every notice stores,
for each mandatory section, the exact character span of the section body in the
clean Markdown (front matter included) and the verbatim quote at that span.

Annotation provenance
---------------------
The spans are located by an independent heading rule over the Markdown body
(Markdown headings and plain-text leaflet questions are both recognised), then
read and confirmed by an AI annotator against the document text.  The label is
therefore **"AI-assisted annotation, pharmacist review pending"**: it is not a
hand-verified reference until a pharmacist has reviewed every row.

Offsets are Python string indices (Unicode code points) into the file decoded as
UTF-8, not byte offsets.

Usage::

    python tooling/cleaning-lab/eval/extraction/build_notice_sample.py
    python tooling/cleaning-lab/eval/extraction/build_notice_sample.py --dump
    python tooling/cleaning-lab/eval/extraction/build_notice_sample.py --check
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

LAB_ROOT = Path(__file__).resolve().parents[2]          # tooling/cleaning-lab
REPO_ROOT = LAB_ROOT.parent.parent                       # repository root
OUTPUT_DIR = LAB_ROOT / "output"
MANIFEST = OUTPUT_DIR / "manifest.jsonl"
SAMPLE_PATH = Path(__file__).resolve().parent / "notice-sample.json"

SAMPLE_SIZE = 20
SCHEMA_VERSION = "1.0"
ANNOTATION_LABEL = "AI-assisted annotation, pharmacist review pending"
ANNOTATOR = "SubQ Savant 1.4 Free (AI subagent)"

CANONICAL_KEYS = ["indications", "contre_indications", "posologie", "interactions"]
FRONT_MATTER = re.compile(r"^---\n(.*?)\n---\n", re.S)
HEADING = re.compile(r"(?m)^(#{1,6})[ \t]*(.*)$")

# --- independent structure rules (French and English patient leaflets) ------
MAJOR_QUESTION = re.compile(
    r"^\s*(\d+)\s*[\.\)]?\s*(?:qu['’]est|quelles|comment|quels|que contient|contenu|"
    r"what|how|indications?|posologie|dosage|side effects|possible side effects|"
    r"effets ind)", re.I)
CONDITION_START = re.compile(
    r"^\s*(?:ne (?:prenez|donnez|utilisez|pas|jamais)|n['’](?:utilisez|utiliser|prenez)|"
    r"do not (?:take|use)|who should not|when (?:you )?should not)", re.I)
INTERACTION_START = re.compile(
    r"^\s*(?:autres m[ée]dicaments|other medicines|taking other medicines|"
    r"prise d['’]autres m[ée]dicaments|interactions? m[ée]dicament)", re.I)
TOPIC_BOUNDARY = re.compile(
    r"^\s*(?:grossesse|allaitement|fertilit|conduite|avertissements?|faites attention|"
    r"mises? en garde|warnings?|autres informations|general information)", re.I)
INTERACTION_CONTINUATION = re.compile(
    r"avec des aliments|avec d['’]autres m[ée]dicaments|avec les aliments|"
    r"aliments et boissons|with food|with other medicines|en m[êe]me temps", re.I)


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def fold(text: str) -> str:
    text = (text or "").replace("’", "'").replace("‘", "'")
    for source, target in (("éèêë", "e"), ("àâä", "a"), ("îï", "i"), ("ôö", "o"),
                          ("ùûü", "u"), ("ç", "c")):
        text = re.sub(f"[{source}]", target, text)
    return re.sub(r"\s+", " ", text).strip().lower()


def load_notices() -> list[dict]:
    rows = [json.loads(line) for line in
            MANIFEST.read_text(encoding="utf-8").splitlines() if line.strip()]
    notices = [row for row in rows
               if row.get("artifact_type") == "document"
               and row.get("part_id") == "notice"
               and row.get("status") == "clean"]
    for row in notices:
        row["path"] = OUTPUT_DIR / row["output_path"].replace("\\", "/")
    return notices


def select(notices: list[dict], size: int = SAMPLE_SIZE) -> list[dict]:
    """Stratified by completeness class (proportional), spread over medicines.

    Complete = the cleaner found all four mandatory sections.  The quota is
    proportional to each class's share of the clean notices, and a notice is
    skipped when its medicine is already represented (until the class is
    exhausted), so the sample covers as many medicines as possible.
    """
    complete = [n for n in notices if not n.get("key_sections_missing")]
    incomplete = [n for n in notices if n.get("key_sections_missing")]
    quota_complete = round(size * len(complete) / len(notices))
    quota = {"complete": quota_complete, "incomplete": size - quota_complete}
    chosen: list[dict] = []
    chosen_ids: set[str] = set()
    chosen_medicines: set[str] = set()
    for name, pool in (("complete", complete), ("incomplete", incomplete)):
        want = quota[name]
        ordered = sorted(pool, key=lambda n: sha(n["document_id"]))
        picked = 0
        for allow_repeat in (False, True):
            for row in ordered:
                if picked >= want:
                    break
                if row["document_id"] in chosen_ids:
                    continue
                medicine = (row.get("medicine_ids") or ["?"])[0]
                if not allow_repeat and medicine in chosen_medicines:
                    continue
                chosen.append(row)
                chosen_ids.add(row["document_id"])
                chosen_medicines.add(medicine)
                picked += 1
    chosen.sort(key=lambda n: ((n.get("medicine_ids") or ["?"])[0], n["document_id"]))
    return chosen


def split_front_matter(text: str) -> tuple[dict, str, int]:
    match = FRONT_MATTER.match(text)
    if not match:
        raise ValueError("no YAML front matter")
    import yaml
    return yaml.safe_load(match.group(1)), text[match.end():], match.end()


def toc_end(body: str) -> int:
    """End offset of the leaflet table of contents, or 0 when there is none.

    A TOC is a run of consecutive numbered lines 1..n that is immediately
    followed by a second "1." line (the real section 1).  Without that restart
    the numbered lines are real sections and nothing is skipped.
    """
    numbered = [(m.start(), m.end(), int(m.group(1))) for m in
                re.finditer(r"(?m)^\s*(\d+)[\.\)]?\s+\S.*$", body[:12000])]

    def confirmed(run: list[tuple[int, int, int]]) -> int:
        if len(run) >= 4 and run[0][2] == 1:
            restart = re.search(r"(?m)^\s*#{0,6}\s*1[\.\)]?\s+\S",
                                body[run[-1][1]:run[-1][1] + 600])
            if restart:
                return run[-1][1]
        return 0

    run: list[tuple[int, int, int]] = []
    for item in numbered:
        if not run:
            run = [item]
            continue
        if item[2] == run[-1][2] + 1 and item[0] - run[-1][1] < 400:
            run.append(item)
            continue
        end = confirmed(run)
        if end:
            return end
        run = [item]
    return confirmed(run)


def structure(body: str) -> list[dict]:
    """Every structural line: Markdown heading or plain-text leaflet heading."""
    entries = []
    for match in HEADING.finditer(body):
        entries.append({"start": match.start(), "line_end": match.end(),
                        "level": len(match.group(1)), "text": match.group(2).strip(),
                        "kind": "markdown"})
    for match in re.finditer(r"(?m)^[^\n#].*$", body):
        text = match.group(0).strip()
        if not text:
            continue
        level = 0
        if MAJOR_QUESTION.match(text):
            level = 2
        elif CONDITION_START.match(text) or INTERACTION_START.match(text) or TOPIC_BOUNDARY.match(text):
            level = 4
        if level:
            entries.append({"start": match.start(), "line_end": match.end(),
                            "level": level, "text": text, "kind": "plain"})
    entries.sort(key=lambda entry: entry["start"])
    # a plain line inside a Markdown heading cannot happen; drop duplicates
    unique = []
    for entry in entries:
        if not unique or entry["start"] >= unique[-1]["line_end"]:
            unique.append(entry)
    return unique


def _number(entry: dict) -> int | None:
    match = MAJOR_QUESTION.match(entry["text"])
    return int(match.group(1)) if match else None


def _starts(entry: dict, key: str) -> bool:
    text = fold(entry["text"])
    number = _number(entry)
    if key == "indications":
        return (number == 1 and bool(re.search(r"qu.est|dans quels cas|what is|what are", text))) \
            or bool(re.search(r"qu.est[- ]ce que .{0,160}(?:dans quels cas|utilis)|"
                              r"what is .{0,160}?(?:used|for)\b", text))
    if key == "posologie":
        return (number == 3 and bool(re.search(r"comment|how|posolog|dosage", text))) \
            or bool(re.search(r"comment (?:utiliser|prendre)|how (?:to|should|do) .{0,40}?(?:take|use)", text))
    if key == "contre_indications":
        return bool(CONDITION_START.match(entry["text"]))
    if key == "interactions":
        return bool(INTERACTION_START.match(entry["text"]))
    return False


def _heading_like(entry: dict) -> bool:
    """A plain line only counts as the start of another section when it looks
    like a heading (Markdown heading, numbered question, or list intro)."""
    if entry["kind"] == "markdown" or MAJOR_QUESTION.match(entry["text"]):
        return True
    text = entry["text"].rstrip()
    return text.endswith(":") or (len(text) <= 120 and text.isupper())


def span_for(body: str, key: str, entries: list[dict], cleaner_entry: dict | None,
             after: int) -> dict:
    candidates = [index for index, entry in enumerate(entries)
                  if entry["start"] >= after and _starts(entry, key)]
    if key == "contre_indications" and candidates:
        # prefer the main list intro: a Markdown heading, ideally ending in ":"
        # (a pregnancy warning sentence can also begin with "Ne prenez jamais")
        ranked = sorted(candidates, key=lambda index: (
            entries[index]["kind"] != "markdown",
            not entries[index]["text"].rstrip().endswith(":"),
            index))
        start_index = ranked[0]
    else:
        start_index = candidates[0] if candidates else -1
    if start_index < 0:
        return {"status": "NOT_FOUND_IN_DOCUMENT", "start": None, "end": None,
                "heading": "", "quote": "", "method": "none", "heading_start": None,
                "note": "no heading or keyword for this section was found"}
    entry = entries[start_index]
    end = len(body)
    for following in entries[start_index + 1:]:
        if key in ("indications", "posologie"):
            number = _number(following)
            if number is not None and number > (1 if key == "indications" else 3):
                end = following["start"]
                break
            if following["level"] <= 2 and not _starts(following, key):
                end = following["start"]
                break
        else:
            # a sub-section ends at the next *topic*: another major question,
            # a known sibling topic, or a top-level heading.  Arbitrary deep
            # sub-headings stay inside the section.
            number = _number(following)
            other_key = any(other != key and _starts(following, other)
                            for other in CANONICAL_KEYS) and _heading_like(following)
            is_topic = ((number is not None and number != _number(entry))
                        or TOPIC_BOUNDARY.match(following["text"])
                        or other_key
                        or following["level"] <= 2)
            if not is_topic:
                continue
            if key == "interactions" and INTERACTION_CONTINUATION.search(following["text"]):
                continue
            if key == "contre_indications" and _starts(following, "contre_indications"):
                continue
            end = following["start"]
            break
    start = entry["line_end"]
    while start < len(body) and body[start] in "\r\n":
        start += 1
    quote = body[start:end].rstrip()
    end = start + len(quote)
    if not quote:
        return {"status": "NOT_FOUND_IN_DOCUMENT", "start": None, "end": None,
                "heading": entry["text"], "quote": "", "method": "heading_rule",
                "heading_start": entry["start"],
                "note": "heading found but the section body is empty"}
    note = ""
    cleaner_hint = ""
    if cleaner_entry is not None:
        cleaner_hint = (f"cleaner map: [{cleaner_entry['start_char']}, "
                        f"{cleaner_entry['end_char']})")
        if abs(cleaner_entry["start_char"] - entry["start"]) > 40:
            note = "cleaner map disagreed; independent heading rule used"
    swallowed = []
    for inner in entries:
        if start <= inner["start"] and inner["line_end"] <= end:
            for other in CANONICAL_KEYS:
                if other != key and _starts(inner, other):
                    swallowed.append(other)
            number = _number(inner)
            if number is not None:
                swallowed.append(f"question-{number}")
    return {"status": "FOUND", "start": start, "end": end, "heading": entry["text"],
            "quote": quote, "method": "heading_rule", "heading_start": entry["start"],
            "note": note, "cleaner_hint": cleaner_hint, "swallowed": swallowed}


def cleaner_hint(meta: dict, key: str) -> dict | None:
    codes = {"indications": "indications", "contre_indications": "contraindications",
             "posologie": "dosage", "interactions": "interactions"}
    found = [entry for entry in (meta.get("sections") or [])
             if entry.get("code") == codes[key]]
    return found[0] if found else None


def build() -> dict:
    notices = load_notices()
    sample = select(notices)
    rows = []
    for index, notice in enumerate(sample, start=1):
        text = notice["path"].read_text(encoding="utf-8")
        meta, body, body_start = split_front_matter(text)
        entries = structure(body)
        after = toc_end(body)
        sections = {}
        for key in CANONICAL_KEYS:
            span = span_for(body, key, entries, cleaner_hint(meta, key), after)
            if span["status"] == "FOUND":
                span["start"] += body_start
                span["end"] += body_start
                # the quote must be verbatim at the recorded offsets
                assert text[span["start"]:span["end"]] == span["quote"], (
                    notice["document_id"], key)
            sections[key] = span
        rows.append({
            "sample_id": f"EX{index:03d}",
            "document_id": notice["document_id"],
            "medicine_id": (notice.get("medicine_ids") or [""])[0],
            "medicine_name": (notice.get("medicine_names") or [""])[0],
            "inn": notice.get("inn", ""),
            "brand_name": notice.get("brand_name", ""),
            "title": notice.get("title", ""),
            "source_id": notice.get("source_id", ""),
            "language": notice.get("language", ""),
            "file_path": notice["path"].relative_to(REPO_ROOT).as_posix(),
            "sha256": hashlib.sha256(notice["path"].read_bytes()).hexdigest(),
            "char_count": len(text),
            "front_matter_chars": body_start,
            "cleaner_key_sections_missing": notice.get("key_sections_missing") or [],
            "sections": {key: sections[key] for key in CANONICAL_KEYS},
        })
    counts = Counter()
    for row in rows:
        for key, span in row["sections"].items():
            counts[(key, span["status"])] += 1
    return {
        "schema_version": SCHEMA_VERSION,
        "annotation": ANNOTATION_LABEL,
        "annotator": ANNOTATOR,
        "annotated_at": "2026-12-10",
        "corpus": "tooling/cleaning-lab/output/documents (cleaned Markdown, front matter included)",
        "offsets": "Python character (Unicode code point) offsets into the file decoded as UTF-8",
        "boundary_convention": ("gold span = the section body only: it starts after the heading "
                                "line and ends where the next section heading starts"),
        "selection": ("stratified by completeness class (proportional quota) and spread over "
                      "medicines; deterministic order by sha256(document_id)"),
        "sample_size": len(rows),
        "corpus_notices": len(notices),
        "section_status_counts": {f"{key}:{status}": count
                                  for (key, status), count in sorted(counts.items())},
        "notices": rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dump", action="store_true",
                        help="print every annotated span for review")
    parser.add_argument("--check", action="store_true",
                        help="only verify the committed sample is reproducible")
    args = parser.parse_args()
    document = build()
    if args.check:
        existing = json.loads(SAMPLE_PATH.read_text(encoding="utf-8"))
        print("reproducible" if existing == document else "MISMATCH: committed sample differs")
        return 0 if existing == document else 1
    if args.dump:
        for row in document["notices"]:
            print(f"\n{row['sample_id']} {row['document_id']} medicine={row['medicine_id']} "
                  f"missing_cleaner={row['cleaner_key_sections_missing']}")
            for key, span in row["sections"].items():
                print(f"  {key:20s} {span['status']:22s} [{span['start']}, {span['end']}) "
                      f"method={span['method']} note={span['note']}")
                if span.get("swallowed"):
                    print("    swallowed:", span["swallowed"])
                if span["quote"]:
                    print("    heading:", span["heading"][:110])
                    print("    head:", repr(span["quote"][:90]))
                    print("    tail:", repr(span["quote"][-90:]))
        return 0
    SAMPLE_PATH.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n",
                           encoding="utf-8")
    print(f"wrote {SAMPLE_PATH} ({document['sample_size']} notices)")
    print(json.dumps(document["section_status_counts"], indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
