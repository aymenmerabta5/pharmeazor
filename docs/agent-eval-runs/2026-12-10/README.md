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
baab821ddcfee0262619cf83177663b8c3dea7930949bfa3b9cc0cbf8aa99f00  base-suite/out-of-scope-refusal.json
297754d56367798faae5e98f4546c70c7c375c0feb4254c370735e92e9ffd9bb  base-suite/results.jsonl
eef0bddbf9ead14f4b2d2b94ef331b821ab118e7b0869f9c5fef0530bdca0d3e  base-suite/smoke.json
706def2bd64c34633b2c60a4bb6adea4604095348bda40c3e4f55dc4e4f1a145  base-suite/summary.json
22ae1f69d053a8572a53899522918797bddddf718d19eb34700b92da517556b2  out-of-scope-refusal-pass3/results.jsonl
51522e8d65864ae3cee5967d61f6bc11578ac9960bed4c766bd367901793f7e1  out-of-scope-refusal-pass3/summary.json
```

Only these six files were copied. No environment file, credential or proxy
secret is included; the replies and assertions are the whole content.

## Limits

- One host, one run per scope, no repeats for `smoke`.
- The eight stub-based evals never reached the model, so nothing here measures
  them.
- Both passing evals recorded `toolCallCount: 0`, so this measures the model
  turn and the refusal behaviour, not retrieval quality or the tools.
