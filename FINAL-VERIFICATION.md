# Final verification — 2026-12-09

This is the gate replay for the H2 work described in [`JOURNAL.md`](JOURNAL.md)
and mapped in [`docs/SUBMISSION.md`](docs/SUBMISSION.md). It records what ran,
what passed, what failed, and what was not run. A red gate is not rounded up to
green because the change looks correct.

## Environment

- Windows 11, Bun 1.4.5, Node 24.19.0 (the repository pin; the local machine
  runs Node 26), TypeScript 7, Turbo 2.11.11.
- Next.js 16.4.6 with Turbopack; Eve 1.0.1.
- PostgreSQL 18.7 + pgvector and Neo4j 5.26.34 run from
  `docker-compose.yml`; `.env.local` points at the local Neo4j on port 7475.
- Live registry projection on 2026-12-12: build id
  `ea87ae0091f2b43683b493c47c1259e752814fd3bcafd41458a9122b46aa5b70`
  (3,156 nodes / 12,676 edges), verified by `bun run retrieval:graph:verify`
  with 0 lifecycle violations and `RouteOfAdministration` 0. The H2 replay used
  the fetched `kg-v1` artifact
  `d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a`,
  SHA-256 `42a2dd6b9a4479a285b14a210f31d0b324f3cc7b58779786d88c06062a59fbbd`
  (3,187 nodes / 14,869 edges), materialized by `bun run retrieval:fetch:graph`;
  the two build ids are not the same artifact.
- Upstream merge: `origin/main` at `872f5c0`, merged as `27b1576`. The merge
  brought the re-pinned artifact, authority-overlap UI/contracts, the W5/W6
  plan, `docs/VERSIONS.md`, and the RS-06 fix.
- Base commits before H2: `6fe1864` (agent grounding) and `16090e6`
  (citation validation). The working tree also contains the larger pre-existing
  mobile/web refactor; those files are not part of this change.

## Gate results

| Gate                 | Command                                                     | Result      | Evidence                                               |
| -------------------- | ----------------------------------------------------------- | ----------- | ------------------------------------------------------ |
| Typecheck            | `bun run typecheck`                                         | **PASS**    | 23/23 tasks, no type errors                            |
| Workspace format     | `bun run format:check`                                      | **PASS**    | 25/25 tasks                                            |
| Root format          | `bunx --no-install oxfmt --check .`                         | **PASS**    | 1,747 files                                            |
| Lint (all stages)    | `bun run lint:all`                                          | **PASS**    | All stages green, typecheck 23/23                      |
| Tests                | `bun run test`                                              | **PASS**    | 1,298 pass, 1 skipped, 0 fail, 11 tasks                |
| Build                | `bun run build`                                             | **PASS**    | CI Build job passed on `a1ae545`; local network failed |
| Harness build        | `bun x --cwd apps/harness eve build --skip-sandbox-prewarm` | **PASS**    | Nitro server built, 9.94 MB output                     |
| Web build            | `bun run --cwd apps/web build`                              | **PASS**    | Next.js 16.4.6, 47 pages, exit 0                       |
| Architecture check   | `bunx --bun ghostinit@0.1.0 check --json`                   | **PASS**    | 0 blockers, 0 high, 0 medium                           |
| Generated state      | `bunx --bun ghostinit@0.1.0 sync --check --json`            | **PASS**    | `inSync: true`                                         |
| Name fixture         | `bun run names:verify`                                      | **PASS**    | 51 cases, 12 equivalence samples, 377 groups           |
| Name measurement     | `bun run names:measure -- --assert`                         | **PASS**    | All thresholds met                                     |
| Chain fixture        | `bun run reasoning:chains:verify`                           | **PASS**    | 7/7 closures, 150 targets                              |
| Chain measurement    | `bun run reasoning:chains:measure`                          | **PASS**    | 7/7 exact, micro P/R/F1 = 1, 0 truncated               |
| Scenario fixture     | `bun run reasoning:scenarios:verify`                        | **PASS**    | Pinned `d13453fd...`, 0 fact failures                  |
| Scenario score       | `bun run reasoning:scenarios:score`                         | **PASS**    | 12/12 scenarios, 13/13 labels, pinned                  |
| Fetch-helper tests   | `python -m unittest discover -s tooling/cleaning-lab/tests` | **PASS**    | 22 tests, including 4 new fetch tests                  |
| Agent eval discovery | `bun run --cwd apps/harness eval:list`                      | **PASS**    | 13 evals listed (10 base + 3 agent-scripts)            |
| Agent eval run       | `bun --env-file=.env.local run eval` in `apps/harness`      | **PARTIAL** | 2 stub-free evals pass; out-of-scope 3/3; 8 blocked    |

## 1. Typecheck

`bun run typecheck` ran all 23 package typecheck tasks:

```text
Tasks:    23 successful, 23 total
```

The merged H2 packages passed: `@repo/modules` (183 files), `@repo/api`
(364 files), `pharmeazor-eve` (109 files), `mobile` (505 files), and `web`
(836 files).

## 2. Formatting

`bun run format:check` passed 25/25 workspace tasks. The root check from CI also
passed:

```text
bunx --no-install oxfmt --check .
All matched files use the correct format.
Finished in 153ms on 1747 files
```

The first post-merge pass found formatting drift in the regenerated chain result
files; they were formatted, and the check above is the second pass. The generated
`tooling/rules/eval/names` directory is excluded from `oxfmt` because the
generator owns its byte-level formatting and the manifest hashes depend on it.

## 3. Lint

`bun run lint:all` passes end to end: source authority (8 sources),
dependency-security integrity, `oxlint --deny-warnings .`, import aliases,
Next.js parity, i18n navigation imports, feature-folder and frontend-ownership
(1,459 files), RTL, animations, server-only, and the Turbo typecheck (23/23
tasks).

The first post-merge pass stopped at the RTL scan on
`apps/mobile/src/lib/i18n.tsx:51`. The match was the prose phrase
"left-to-right" inside a JSDoc comment, not a utility class. The comment now
says "LTR", the scanner passes, and no rule or threshold was changed. The file
is still part of the pre-existing mobile refactor; this is a comment-only edit.

The CI whitespace stage also failed on two pre-existing cleaning-lab fixtures
(`thesaurus/classes-excerpt.txt` and `thesaurus/referential-excerpt.txt`, added
in `c4b5df7`) whose wrapped lines ended in a space. The parser strips every line
before joining, so the spaces carry no meaning; they were trimmed and all 10
`test_thesaurus` cases still pass.

## 4. Tests

`bun run test` passed all 11 test tasks:

| Suite             | Result                              |
| ----------------- | ----------------------------------- |
| `@repo/api`       | 254 pass, 0 fail (31 files)         |
| `@repo/modules`   | 400 pass, 0 fail (23 files)         |
| `pharmeazor-eve`  | 62 pass, 0 fail (11 files)          |
| `@repo/benchmark` | 258 pass, 1 skip, 0 fail (32 files) |
| `@repo/services`  | 164 pass, 0 fail (16 files)         |
| `web`             | 102 pass, 0 fail (12 files)         |
| `mobile`          | 34 pass, 0 fail (7 files)           |
| `@repo/billing`   | 18 pass, 0 fail (2 files)           |
| `@repo/email`     | 3 pass, 0 fail (2 run summaries)    |
| `@repo/analytics` | 2 pass, 0 fail                      |
| `@repo/testing`   | 1 pass, 0 fail                      |

Total: **1,298 passed, 1 skipped, 0 failed**. The skipped test is the live Groq
smoke test in `packages/benchmark/tests/smoke/live.test.ts`; it is skipped by
design without a model endpoint.

The H2 suites specifically include:

- `packages/modules/tests/name-resolution.test.ts`: 31 pass.
- `packages/api/tests/graph-chain.test.ts`: 6 pass.
- `packages/modules/tests/reasoning-chain.test.ts`: 21 pass.
- `apps/harness/tests/*`: instructions format, extraction, internal auth,
  retrieval client, reasoning client, corpus search, and sandbox contract.

The offline Python suites are separate from `bun run test`:
`python -m unittest discover -s tooling/cleaning-lab/tests` ran 22 tests
(including the 4 new `test_fetch_graph_artifact.py` cases), and
`tooling/tests` remains covered by its own documented command.

## 5. Build

The post-merge `bun run build` failed after 17m36s while building the Eve sandbox
Docker image, before the harness or Next.js compile steps:

```text
[5/8] RUN ... python3 -m pip install ... --requirement .../requirements.txt
...
Downloading cryptography-50.0.2-cp311-abi3-manylinux_2_34_x86_64.whl (4.8 MB)
...
ERROR: THESE PACKAGES DO NOT MATCH THE HASHES FROM THE REQUIREMENTS FILE.
    unknown package:
        Expected sha256 9dab55f57c74c3cad24c323bacbbd04be4705ba6eb0d92e920b1fc4837ed5079
             Got        13b12acf7b2a84c9f06ef136457cf80ecfe52f0dfed30d3b1c35b94fc1417642
```

The expected hash is the official PyPI hash for that `cryptography` wheel; the
downloaded file was different. The download ran at roughly 9-25 kB/s and the
`cryptography` transfer was interrupted partway through before pip continued
with the other packages, which is consistent with a truncated or rewritten
download from the network path. The build refused it, which is the correct
behavior. This is not a TypeScript, bundling, or application error, and the
hash check must not be disabled to force the image through.

The check did not come from `requirements.lock.txt`. That file is still the
comments-only template, and the log shows the Dockerfile took the unhashed
`requirements.txt` branch. pip 25 enforces the `#sha256` hash that the package
index publishes for a non-direct requirement (`req.hashes(trust_internet=True)`
in `pip/_internal/operations/prepare.py`), and the official index advertises
`9dab55f5…` for this wheel. So the failure is the package delivery path, not a
missing or stale lock in this repository.

The earlier pre-merge attempt failed with a `ReadTimeoutError` on the same
`cryptography` download. To separate environment from code, the two build halves
were run directly after the merge and both pass:

- `bun x --cwd apps/harness eve build --skip-sandbox-prewarm` built the Nitro
  server (`apps/harness/.output`, 9.94 MB).
- `bun run --cwd apps/web build` compiled Next.js 16.4.6 with Turbopack, ran
  TypeScript, generated all 47 static pages, and exited 0.

`--skip-sandbox-prewarm` produces an output that is not deployable without the
sandbox image, so it is not a substitute for the full gate. The same full gate
ran in GitHub Actions on `a1ae545`: the CI `Build` job ran `bun run build` on an
Ubuntu runner with Docker and passed, including the sandbox image prewarm. That
confirms the local hash mismatch was the network path, not the repository or the
lock template. A deploy needs the same working package mirror or a pre-pulled
image cache.

## 6. Architecture and generated state

The pinned `ghostinit@0.1.0 check --json` exited 0:

```json
{
  "success": true,
  "exitCode": 0,
  "data": { "findings": [], "summary": { "blockers": 0, "highs": 0, "mediums": 0 } }
}
```

`bunx --bun ghostinit@0.1.0 sync --check --json` also exited 0 and reported the
generator-owned registries in sync (`inSync: true`; modules `billing`,
`clinical`, `identity`, `retrieval`; procedures `health`, `me`).

The unqualified `ghostinit` on this machine is version 0.1.1, which rejects the
state file written by the pinned 0.1.0 generator (`capability: "eve"` is no
longer in its schema). The repository gates pin 0.1.0; the 0.1.1 binary is an
environment mismatch, not a repository finding. Do not edit
`.ghostinit/state.json` to satisfy it.

## 7. Retrieval and evaluation checks

### Artifact

`bun run retrieval:fetch:graph` materialized the pinned artifact and validated
both identities:

```text
ok: d13453fd874c... sha256=42a2dd6b9a44... (11885649 bytes)
```

The fetch script now also derives the sibling `manifest.json` that the apply and
verify workers read. A fresh checkout never runs the builder, so without this
the documented fetch → apply flow could not work. The manifest is copied from
the validated artifact's embedded build report; four unit tests pin its shape and
its refusal of an incomplete report.

`bun run retrieval:graph:apply -- --apply` wrote 45 statements and removed 131
stale nodes/edges. `bun run retrieval:graph:verify` reported `ok: true`, 0
mismatches, 0 lifecycle violations, 3,187 nodes / 14,869 edges.

### Names

`bun run names:verify` passed: 51 cases, 12 equivalence samples, 377 groups (188
multi-product), every expected set matches the pinned artifact. The dataset hash
is `44be961bf762982bca9b1cf803473812ce4f1b9b18ca681abc4c3ffd2949c635`;
the equivalence hash is
`4ef2da9be7bb729c82fea579dc915b520c860297d517497b708beab43ce4df84`.
Both hashes are unchanged from the earlier artifact because the register rows the
fixture selects did not move.

The replay caught one fixture-verifier divergence earlier in H2. The verifier's
first form and salt tables split the products into 383 groups, while the
generator and resolver both produced 377. The 12 committed equivalence samples
agreed under both taxonomies, so the verifier passed while reporting a partition
it did not actually share. The verifier's independently coded tables now
reproduce the generator and resolver partition; the group count above is the
post-fix result.

`bun run names:measure -- --assert` passed every manifest threshold:

```text
register names: 51 cases, verdict 100%, top-1 100%, top-3 recall 96.135%,
precision 99.291%, exact set 100%, silent 0, false 0, equivalence 12/12
  baseline: verdict 72.549%, top-1 76.596%, top-3 72.577%, exact set 74.419%
```

Result files:
`tooling/rules/eval/names/results/names-2026-12-09.{json,md}`.

### Chains

`bun run reasoning:chains:verify` passed all seven scenarios (CH-01 to CH-07)
against the pinned artifact, with closures of 4, 0, 8, 22, 0, 2, and 114 targets
(150 total). The live measurement is in
`tooling/rules/eval/reasoning-chains/results/chains-2026-12-09.{json,md}`:
7/7 exact set matches, micro P/R/F1 = 1, 0 truncated, median 97.723 ms, maximum
250.351 ms.

### Reasoning scenarios

`bun run reasoning:scenarios:verify` now **passes** against the pin:

```text
verified:  48 facts, 486 properties
explicit:  220 property comparisons
skipped:   9 non-graph assertions
result: PASS
```

`bun run reasoning:scenarios:score` reproduced **12/12 scenarios and 13/13
labels** against the pinned artifact (`identityMatchesPin: true`,
`provisional: false`). The earlier `ea87ae...` pin and the local `851718...`
rebuild are historical; their provisional status is recorded in
`docs/reasoning-evaluation.md`.

### Agent evals

`bun run --cwd apps/harness eval:list` discovered all 13 evals: the 10 base
evals (`corpus-empty-abstention`, `corpus-grounding`, `dose-compute`,
`dose-verify-mismatch`, `graph-reasoning`, `injection-as-data`,
`interaction-thesaurus`, `out-of-scope-refusal`, `registry-routing`, `smoke`)
and the 3 `agent-scripts` evals.

A local run on 2026-12-10 executed the suite against the real model: `smoke`
and `out-of-scope-refusal` passed, and `out-of-scope-refusal` passed 3/3
repeats. The remaining stub-based evals, which Eve 1.0.1 permits only for a
caller granted `allowToolStubs` (e.g. a Vercel OIDC service caller), could not
run locally without altering auth. `docs/AGENT-EVALS.md` records the partial scope and claims no
suite-wide `pass^3`.

## 8. Not run

| Item                         | Why                                                                                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run install:verified`   | No dependency was added or changed in H2; rerunning it would mutate the installed graph without measuring a change. The existing install is the one the gates used.                                                    |
| `bun run start:production`   | Long-running production supervisor. `bun run dev` ran on 2026-12-12 after the readiness fix: `[ghostinit] development processes ready`, `/api/health` 200, smoke 5/5 (see §11). The production supervisor was not run. |
| Live `eve eval` and `pass^3` | Partial: the 2 stub-free evals pass locally (`out-of-scope-refusal` 3/3); the stub-based evals are blocked because Eve 1.0.1 allows tool stubs only for a caller granted `allowToolStubs` (e.g. Vercel OIDC).          |
| Defense rehearsal            | `docs/DEFENSE.md` is written; the live rehearsal is a human activity, not a repository gate.                                                                                                                           |

## 9. Verdict

The H2 code is type-safe, formatted, linted, unit-tested, and builds in both the
harness and the web application. The full `bun run build`, including the Eve
sandbox image, passed in CI on `a1ae545`. The architecture checker and
generated-state check are clean. The name, chain and scenario measurements are
reproducible against the pinned artifact, and the scenario verifier and scorer
agree on that identity.

No required repository gate is red. The live agent eval is only partially
measured: on 2026-12-10 two no-stub evals passed against the real model
(`out-of-scope-refusal` 3/3 repeats), and the eight stub-based evals remain
unmeasured because tool stubs require a caller granted `allowToolStubs`. An
earlier attempt in this network hit Groq HTTP 403; the later run is recorded in
`docs/agent-eval-runs/2026-12-10/`. The human
annotation and rehearsal items are tracked in `docs/SUBMISSION.md`; this
verification does not claim them as delivered.

## 10. Addendum — sources panel parity

After the replay above, the corpus evidence projection moved to
`packages/contracts/src/agent-evidence.ts` and the mobile surface gained the
sources panel, grounding banner and relation count the web already had. The
modified tree re-ran the affected gates:

| Gate             | Command                                   | Result   | Evidence                                                                                               |
| ---------------- | ----------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| Typecheck        | `bun run lint:all` (typecheck stage)      | **PASS** | 23/23 tasks; contracts 12 files                                                                        |
| Workspace format | `bun run format:check`                    | **PASS** | 25/25 tasks                                                                                            |
| Root format      | `bunx --no-install oxfmt --check .`       | **PASS** | 1,747 files                                                                                            |
| Lint             | `bun run lint:all`                        | **PASS** | 23/23 tasks                                                                                            |
| Tests            | `bun run test`                            | **PASS** | 11/11 tasks; mobile 34, web 102, total 1,298                                                           |
| Architecture     | `bunx --bun ghostinit@0.1.0 check --json` | **PASS** | 0 blockers, 0 high, 0 medium                                                                           |
| Generated state  | `bunx --bun ghostinit@0.1.0 sync --check` | **PASS** | `inSync: true`                                                                                         |
| Build            | `bun run build`                           | **PASS** | CI run 48420024841, 8/8 jobs, full sandbox prewarm (8 jobs at that commit; the workflow now defines 9) |

The full `bun run build` was not re-run locally because the sandbox prewarm is
network-blocked in this checkout; GitHub Actions ran it on `a1e4ac3` and all
eight jobs passed, including the Eve sandbox image prewarm. The retrieval, name,
chain, scenario and scorer gates were not re-run for this addendum: the change
touches the presentation projection and mobile rendering, not the corpus,
embeddings, graph artifact, resolver or scorer. Their recorded results above
remain the evidence for those layers.

## 11. Closure — trace relations, version comparison, submission

On 2026-12-11 the tree gained the validated reasoning path (`path` in
`packages/contracts/src/reasoning.ts`), the relation projection in
`packages/contracts/src/agent-evidence.ts`, grouped relation views in the web
and mobile traces, side-by-side document-version comparison in both apps, the
Week-5 acceptance matrix, and the exported defence deck. The gates below were
re-run on that tree:

| Gate             | Command                                                                                               | Result   | Evidence                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Typecheck        | `bun run lint:all` (typecheck stage)                                                                  | **PASS** | 23/23 tasks; web 910, mobile 568, modules 203 files                                                                       |
| Workspace format | `bun run format:check`                                                                                | **PASS** | 25/25 tasks                                                                                                               |
| Root format      | `bun x oxfmt --check .`                                                                               | **PASS** | 2,004 files                                                                                                               |
| Lint             | `bun run lint:all`                                                                                    | **PASS** | 23/23 tasks; import, RTL, animation, server-only and ownership checks pass                                                |
| Tests            | `bun run test`                                                                                        | **PASS** | 11/11 tasks; web 175, mobile 70, modules 471, api 391, benchmark 291+1 skip, harness 180                                  |
| Build            | `bun run build`                                                                                       | **PASS** | 2/2 app builds (web and mobile) plus the harness build; two dynamic-fs tracing warnings in unchanged source-document code |
| Architecture     | `bunx --bun ghostinit@0.1.0 check --json`                                                             | **PASS** | success; 0 blockers, 0 high, 1 pre-existing MEDIUM (`playwright` in a mobile e2e artifact script)                         |
| Generated state  | `bunx --bun ghostinit@0.1.0 sync --check --json`                                                      | **PASS** | `inSync: true`                                                                                                            |
| Deck export      | `bun x --bun @marp-team/marp-cli@4.5.1 docs/DEFENSE-SLIDES.md --pptx -o docs/Pharmeazor-defence.pptx` | **PASS** | 15 slides; ZIP integrity test clean; page-image PPTX (~3.9 MB)                                                            |

The targeted version and trace suites also passed:
`apps/web/tests/agent-document-versions.test.ts` and
`apps/mobile/tests/agent-document-viewer.test.ts` (34 tests),
`packages/modules/tests/reasoning-trace-path.test.ts` (4),
`packages/modules/tests/agent-evidence-relations.test.ts` (5), and
`apps/harness/tests/reasoning-client.test.ts` (path parser cases).

Not run in this pass: the live `/agent` walkthrough, browser screenshots, the
production deployment, and the timed defence rehearsal. A later 2026-12-12 run
brought up Docker, PostgreSQL, Neo4j and the TEI embedding server: `bun run dev`
reaches ready with Next on 3000 and Eve on 4274, `/api/health` returns 200, the
Playwright smoke suite passes 5/5, seed accounts sign in, `retrieval:demo-tools`
returns real register and Thesaurus rows, and a live hybrid call returned five
cited chunks with the graph arm applied. `/agent` renders on a signed-in session
and `e2e/agent.spec.ts` passes 9/9 with 1 skipped under one worker; no model turn
was sent. The CPU reranker was stopped, so the hybrid call kept fusion order.
These remain owner actions where noted; `docs/ACCEPTANCE-W5-W6.md` carries the
same split.
