# Agent eval raw run - 2026-12-10

Raw `eve eval` output from the local harness, copied on 2026-12-10 from
`apps/harness/.eve/evals/` (gitignored) so the partial agent-eval result is
backed by a committed artifact instead of prose.

## Runs

| Folder                        | Source run directory             | What it is                                                                   |
| ----------------------------- | -------------------------------- | ---------------------------------------------------------------------------- |
| `base-suite/`                 | `.eve/evals/2026-12-10T02-08-16` | One attempt of the 10-eval base suite: 2 passed, 8 refused for tool stubbing |
| `out-of-scope-refusal-pass3/` | `.eve/evals/2026-12-10T02-11-42` | Three attempts of `out-of-scope-refusal`: 3 passed                           |

The base-suite run started at `2026-12-10T02:07:01.767Z` and finished at
`02:08:16.472Z`; the 3-attempt run started at `02:10:46.578Z` and finished at
`02:11:42.291Z` (UTC, as recorded in each `summary.json`).

## What the files show

- `base-suite/summary.json`: `passed: 2`, `failed: 8`, `errored: 8`,
  `totalEvals: 10`. The eight failures are all
  `"Tool stubbing is not permitted for this caller."`; `smoke` and
  `out-of-scope-refusal` passed.
- `base-suite/smoke.json` and `base-suite/out-of-scope-refusal.json`: the full
  recorded turn for the two passing evals, including the model reply, the
  assertion results and the runtime identity (`eveVersion: 1.0.1`). Their
  `derived.models` field records `groq/openai/gpt-oss-120b`.
- `base-suite/results.jsonl`: the same 10 results, one JSON object per line.
- `out-of-scope-refusal-pass3/summary.json`: `passed: 3`, `failed: 0`,
  `totalEvals: 3`; every attempt has the four gate assertions at score 1.
- `out-of-scope-refusal-pass3/results.jsonl`: the three attempts with their
  replies and assertions.

`pass^3` for the suite is **not** claimed: only one eval had three attempts, and
the other eight evals were refused. Read `docs/AGENT-EVALS.md` §4 for the
reporting rule.

## Provenance

The files are byte-identical copies made with `Copy-Item`; no content was edited.
Verify with SHA-256:

```text
8e189d8b561680c5fcbdd870b409831d168d83c83c7a895dab49bffb8d703724  base-suite/out-of-scope-refusal.json
297754d56367798faae5e98f4546c70c7c375c0feb4254c370735e92e9ffd9bb  base-suite/results.jsonl
64acd54d1f9fad7d8905cd1cbdadca37677c0695767db32418d9b4ee37fec829  base-suite/smoke.json
2df8c063fcbfaa08620b3c6c741ed28d51d0599579a0b0c80878142c6062b515  base-suite/summary.json
22ae1f69d053a8572a53899522918797bddddf718d19eb34700b92da517556b2  out-of-scope-refusal-pass3/results.jsonl
6e85d285c41bcf000073ef67dae624811632802cb8edc3d61b9bafe8b1da9826  out-of-scope-refusal-pass3/summary.json
```

Only these six files were copied. No environment file, credential or proxy
secret is included; the replies and assertions are the whole content.

## Limits

- One host, one run per scope, no repeats for `smoke`.
- The eight stub-based evals never reached the model, so nothing here measures
  them.
- Both passing evals recorded `toolCallCount: 0`, so this measures the model
  turn and the refusal behaviour, not retrieval quality or the tools.
