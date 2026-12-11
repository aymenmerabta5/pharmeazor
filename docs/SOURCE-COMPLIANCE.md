# Source compliance record

This is the brief F1 record: for every registered source, when robots.txt and the
terms of use were checked, what the terms review concluded, how many documents were
collected, and which scope the registry allows.

It is a transcription of the collection lab's metadata, not a fresh legal review.
The registry is `tooling/collection-lab/data/metadata/sources.csv`; the per-target
check log is `compliance_checks.csv` (771 rows). Both files live under
`tooling/collection-lab/data/metadata/`, which is gitignored, so a fresh checkout
cannot re-derive the robots/terms fields. The document counts are cross-checked
against the committed snapshot in
[`docs/data/corpus-funnel.json`](./data/corpus-funnel.json), which is generated
from the same `documents.csv`. No robots.txt or terms page was re-fetched while
writing this record (2026-12-10); every value below is what the collection lab
recorded.

## Per-source table

`Mode` is `allowed_mode`, `Review` is `review_status`. `Documents collected` counts
`documents.csv` rows with `collection_status = collected`. `Allowed scope` is the
`allowed_scope` the registry reviewed; robots.txt disallow rules still apply on
top of it (e.g. `PHARMNET_CATALOG` has nine robots disallow rules while its
allowed scope is `/`). Times are 2026-11-20 unless stated.

| Source             | Mode      | Review   | Robots checked at   | Terms checked at    | Terms conclusion | Documents collected | Allowed scope                                                                        |
| ------------------ | --------- | -------- | ------------------- | ------------------- | ---------------- | ------------------: | ------------------------------------------------------------------------------------ |
| `ANPP_RCP`         | AUTOMATED | approved | 2026-11-20T12:54:19 | 2026-11-20T12:55:04 | permitted        |                  38 | `/`                                                                                  |
| `ANPP_SITE`        | AUTOMATED | pending  | 2026-11-20T12:54:22 | -                   | pending          |                   0 | `/wpfd_file/`, `/download/`, `/wp-sitemap`                                           |
| `SANTE_MSP`        | MANUAL    | pending  | 2026-11-20T12:54:33 | -                   | pending          |                  39 | `/`                                                                                  |
| `BDPM_FR`          | AUTOMATED | approved | 2026-11-20T12:54:34 | 2026-11-20T12:55:05 | permitted        |                 197 | `/download/file/`, `/api/options_autocompilation`, `/medicament/`, `/telechargement` |
| `DAILYMED`         | AUTOMATED | approved | 2026-11-20T12:54:37 | 2026-11-20T12:55:06 | permitted        |                 149 | `/dailymed/services/v2/`, `/dailymed/getFile.cfm`                                    |
| `EMA`              | AUTOMATED | pending  | 2026-11-20T12:54:41 | -                   | pending          |                   0 | `/en/documents/product-information/`, `/sitemap.xml`                                 |
| `PHARMNET`         | MANUAL    | pending  | 2026-11-20T12:54:43 | -                   | pending          |                   0 | `/`                                                                                  |
| `PHARMNET_CATALOG` | AUTOMATED | approved | 2026-11-20T12:54:45 | 2026-11-21T17:19:24 | permitted        |                  40 | `/`                                                                                  |

Total collected: 463 documents, matching `docs/sources.md`.

## Verified caveats

- **`SANTE_MSP`: collection preceded the robots check, and the terms review is
  pending.** The 39 documents were collected at `2026-11-20T12:53:48`
  (`corpus-funnel.json`), 45 seconds before the robots check recorded at
  `12:54:33`. The registry records `allowed_mode = MANUAL` and a `pending` terms
  conclusion; the per-target check log records `decision = MANUAL`
  with no robots verdict for each target. In `documents.csv`, the other 40 rows
  for this source are `MANUAL`; `compliance_checks.csv` has 47 `MANUAL` target
  checks, because the check log runs per target, not per document.
  This is not a clean "checked before collection" record.
- **`ANPP_SITE`, `EMA` and `PHARMNET`: review pending, nothing collected.** All
  three have `review_status = pending` and `terms_conclusion = pending`; the
  check log records `REVIEW_REQUIRED` for the first two and `MANUAL` for
  `PHARMNET`. Nothing was collected from any of them. The zero is an incomplete
  review, not a permission denial.
- **`PHARMNET` is superseded.** The registry notes that `pharmnet.dz` answered
  "under maintenance" during reconnaissance; its role moved to
  `PHARMNET_CATALOG` (`pharmnet-dz.com`). The `PHARMNET` review was never
  completed.
- **`DAILYMED` robots.txt returned an HTML response.** The registry records "no
  robots.txt content" (`no_robots_txt_html_response` in the check log), so no
  robots rules were parsed. The terms page was checked and the project owner
  recorded `permitted`; the allowed scope is the two API paths listed above.
- **The "permitted" conclusions are the project owner's recorded determination**
  (`reviewer = project-owner` in `sources.csv`), not a legal opinion. Robots
  results are as fetched by the collection lab: `http_200` for `ANPP_RCP`,
  `BDPM_FR` and `PHARMNET_CATALOG`; an HTML response instead of robots.txt for
  `DAILYMED`; and no rules applying to our user-agent on `ANPP_RCP`.
- **The approved sources were checked before they were collected.**
  `ANPP_RCP`, `BDPM_FR` and `DAILYMED` recorded their terms conclusion at
  `12:55:04`-`12:55:06`, before collection started at `12:59`-`13:01`.
  `PHARMNET_CATALOG` recorded its approval and terms check on 2026-11-21 at
  `17:19:24`, before its snapshot import at `17:47:02`.
- **`ANPP_SITE` and `EMA` have robots rules but no collected documents.** The
  registry keeps their robots rules and reviewed scope; with the review still
  pending, the scope is a proposal rather than an authorization.

## What this record does not show

- It does not prove that any site's terms still say the same thing; no page was
  re-fetched, and the registry has no `next_review_date` set.
- It does not cover third-party redistribution rights beyond the repository's
  own use of public regulatory documents.
- It does not change the corpus: the collection is closed for v1
  ([`docs/sources.md`](./sources.md)).
