# Deposit checklist

The project owner uploads the submission to the teaching platform. This file is
the handover checklist; it is not a receipt. No upload was performed by the
assistant, and no platform receipt is claimed.

## Artifacts to deposit

| Artifact               | Path / source                                    | State                                                              |
| ---------------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| Repository             | tag `w5-w6-2026-12-11-closure`                   | Committed; clean tree at tagging time.                             |
| Defence presentation   | `docs/Pharmeazor-defence.pptx`                   | 15 slides, page-image PPTX; ZIP container tests clean.             |
| Defence script and Q&A | `docs/DEFENSE.md`, `docs/DEFENSE-SLIDES.md`      | Committed. The Markdown deck is the editable source.               |
| Requirement map        | `docs/SUBMISSION.md`, `docs/ACCEPTANCE-W5-W6.md` | Committed, with measured and unrun items separated.                |
| Gate replay            | `FINAL-VERIFICATION.md`                          | Committed; §11 records the 2026-12-11 closure run.                 |
| Engineering journal    | `JOURNAL.md`                                     | Committed through the 2026-12-11 entry.                            |
| Corpus data bundle     | Cloudflare R2, recorded in `docs/DATA.md`        | The raw corpus is not in git; the R2 channel is the delivery path. |
| Final project report   | not produced                                     | Assemble from the docs if the platform requires a PDF report.      |

## Before upload

1. Confirm the tag points at the intended commit and the tree is clean:

   ```bash
   git rev-parse 'w5-w6-2026-12-11-closure^{}'
   git status --porcelain
   ```

2. Open `docs/Pharmeazor-defence.pptx` in PowerPoint (or the platform preview)
   and advance through all 15 slides. The slides are page images, so check that
   each one renders at full size and that the last back-matter slide is not
   presented.
3. Confirm the data bundle is reachable with the credentials the owner holds.
   Do not paste credentials or signed URLs into this file.
4. If a PDF report is required, assemble it from `docs/SUBMISSION.md` and the
   linked evidence; the repository does not contain a generated report PDF.

## Upload and receipt

- Upload the repository archive and the PPTX through the platform's own flow.
- Do not claim completion until the platform shows the upload as received.
- Record the actual receipt here only after it exists:

  | Field             | Value |
  | ----------------- | ----- |
  | Platform          |       |
  | Uploaded at       |       |
  | Submission id/URL |       |
  | Owner confirmed   |       |

An empty table is the honest state before upload. Filling it with a guessed
identifier would be a fabricated deposit receipt.
