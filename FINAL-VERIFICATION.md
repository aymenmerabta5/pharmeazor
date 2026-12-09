# Final verification — 2026-12-09

This is the gate replay for the H2 work described in [`JOURNAL.md`](JOURNAL.md)
and mapped in [`docs/SUBMISSION.md`](docs/SUBMISSION.md). It records what ran,
what passed, what failed, and what was not run. A red gate is not rounded up to
green because the change looks correct.

## Environment

- Windows 11, Bun 1.4.5, Node 26, TypeScript 7, Turbo 2.11.11.
- Next.js 16.4.6 with Turbopack; Eve 1.0.1.
- PostgreSQL 18.7 + pgvector and Neo4j 5.26.34 run from
  `docker-compose.yml`; `.env.local` points at the local Neo4j on port 7475.
- Registry artifact: `kg-v1`, build id
  `d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a`,
  SHA-256
  `42a2dd6b9a4479a285b14a210f31d0b324f3cc7b58779786d88c06062a59fbbd`
  (3,187 nodes / 14,869 edges), materialized by `bun run retrieval:fetch:graph`.
- Upstream merge: `origin/main` at `872f5c0`, merged as `27b1576`. The merge
  brought the re-pinned artifact, authority-overlap UI/contracts, the W5/W6
  plan, `docs/VERSIONS.md`, and the RS-06 fix.
- Base commits before H2: `6fe1864` (agent grounding) and `16090e6`
  (citation validation). The working tree also contains the larger pre-existing
  mobile/web refactor; those files are not part of this change.

## Gate results

| Gate                 | Command                                                     | Result      | Evidence                                              |
| -------------------- | ----------------------------------------------------------- | ----------- | ----------------------------------------------------- |
| Typecheck            | `bun run typecheck`                                         | **PASS**    | 23/23 tasks, no type errors                           |
| Workspace format     | `bun run format:check`                                      | **PASS**    | 25/25 tasks                                           |
| Root format          | `bunx --no-install oxfmt --check .`                         | **PASS**    | 1,740 files                                           |
| Lint (all stages)    | `bun run lint:all`                                          | **FAIL**    | RTL stage flags `apps/mobile/src/lib/i18n.tsx:51`     |
| Tests                | `bun run test`                                              | **PASS**    | 1,266 pass, 1 skipped, 0 fail, 11 tasks               |
| Build                | `bun run build`                                             | **FAIL**    | Eve sandbox image: `cryptography` wheel hash mismatch |
| Harness build        | `bun x --cwd apps/harness eve build --skip-sandbox-prewarm` | **PASS**    | Nitro server built, 9.94 MB output                    |
| Web build            | `bun run --cwd apps/web build`                              | **PASS**    | Next.js 16.4.6, 47 pages, exit 0                      |
| Architecture check   | `bunx --bun ghostinit@0.1.0 check --json`                   | **PASS**    | 0 blockers, 0 high, 0 medium                          |
| Generated state      | `bunx --bun ghostinit@0.1.0 sync --check --json`            | **PASS**    | `inSync: true`                                        |
| Name fixture         | `bun run names:verify`                                      | **PASS**    | 51 cases, 12 equivalence samples, 377 groups          |
| Name measurement     | `bun run names:measure -- --assert`                         | **PASS**    | All thresholds met                                    |
| Chain fixture        | `bun run reasoning:chains:verify`                           | **PASS**    | 7/7 closures, 150 targets                             |
| Chain measurement    | `bun run reasoning:chains:measure`                          | **PASS**    | 7/7 exact, micro P/R/F1 = 1, 0 truncated              |
| Scenario fixture     | `bun run reasoning:scenarios:verify`                        | **PASS**    | Pinned `d13453fd...`, 0 fact failures                 |
| Scenario score       | `bun run reasoning:scenarios:score`                         | **PASS**    | 12/12 scenarios, 13/13 labels, pinned                 |
| Fetch-helper tests   | `python -m unittest discover -s tooling/cleaning-lab/tests` | **PASS**    | 22 tests, including 4 new fetch tests                 |
| Agent eval discovery | `bun run --cwd apps/harness eval:list`                      | **PASS**    | 9 evals listed                                        |
| Agent eval run       | `bun run --cwd apps/harness eval`                           | **NOT RUN** | Groq HTTP 403 in this network                         |

## 1. Typecheck

`bun run typecheck` ran all 23 package typecheck tasks:

```text
Tasks:    23 successful, 23 total
```

The merged H2 packages passed: `@repo/modules` (182 files), `@repo/api`
(363 files), `pharmeazor-eve` (108 files), `mobile` (498 files), and `web`
(835 files).

## 2. Formatting

`bun run format:check` passed 25/25 workspace tasks. The root check from CI also
passed:

```text
bunx --no-install oxfmt --check .
All matched files use the correct format.
Finished in 141ms on 1740 files
```

The first post-merge pass found formatting drift in the regenerated chain result
files; they were formatted, and the check above is the second pass. The generated
`tooling/rules/eval/names` directory is excluded from `oxfmt` because the
generator owns its byte-level formatting and the manifest hashes depend on it.

## 3. Lint

`bun run lint:all` passes these stages before it stops:

- source authority (8 sources),
- dependency-security integrity,
- `oxlint --deny-warnings .`,
- import aliases,
- Next.js parity,
- i18n navigation imports,
- feature-folder and frontend-ownership (1,459 files).

It fails at `lint:rtl`:

```text
RTL violations (use start/end, text-start/end, ms/me, ps/pe, border-s/e):
  apps/mobile/src/lib/i18n.tsx:51 [utility] left-to-right
```

The `&&` chain stops there, so `lint:animations`, `lint:server-only`, and
`typecheck` did not run inside that command. Both lint scripts were run
separately and pass (`Animation imports check passed.`, `Server-only runtime
boundary check passed.`), and `typecheck` passes 23/23 (§1). The aggregate
command is still **not green**.

`apps/mobile/src/lib/i18n.tsx` is one of the pre-existing uncommitted mobile
files. This H2 change does not own or modify it. The violation is a logical
property issue (`left-to-right` instead of a start/end utility), not an H2
regression.

## 4. Tests

`bun run test` passed all 11 test tasks:

| Suite             | Result                              |
| ----------------- | ----------------------------------- |
| `@repo/api`       | 254 pass, 0 fail (31 files)         |
| `@repo/modules`   | 400 pass, 0 fail (23 files)         |
| `pharmeazor-eve`  | 62 pass, 0 fail (11 files)          |
| `@repo/benchmark` | 258 pass, 1 skip, 0 fail (32 files) |
| `@repo/services`  | 164 pass, 0 fail (16 files)         |
| `web`             | 76 pass, 0 fail (11 files)          |
| `mobile`          | 28 pass, 0 fail (6 files)           |
| `@repo/billing`   | 18 pass, 0 fail (2 files)           |
| `@repo/email`     | 3 pass, 0 fail (2 run summaries)    |
| `@repo/analytics` | 2 pass, 0 fail                      |
| `@repo/testing`   | 1 pass, 0 fail                      |

Total: **1,266 passed, 1 skipped, 0 failed**. The skipped test is the live Groq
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
sandbox image, so it is not a substitute for the full gate. It only proves the
harness code compiles. The full Docker build must be re-run on a host with a
working package mirror or a pre-pulled image cache before deployment.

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

`bun run --cwd apps/harness eval:list` discovered all nine evals:
`corpus-empty-abstention`, `corpus-grounding`, `dose-compute`,
`dose-verify-mismatch`, `graph-reasoning`, `injection-as-data`,
`interaction-thesaurus`, `registry-routing`, and `smoke`.

No live run was attempted in this replay. The earlier attempt failed with Groq
HTTP 403 (`MODEL_CALL_FAILED`). `docs/AGENT-EVALS.md` records the
`pass^3` method and explicitly claims no score. The suite is ready; the model
endpoint is the blocker.

## 8. Not run

| Item                                       | Why                                                                                                                                                                                                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run install:verified`                 | No dependency was added or changed in H2; rerunning it would mutate the installed graph without measuring a change. The existing install is the one the gates used.                                                           |
| `bun run dev` / `bun run start:production` | Long-running runtime gates. The web production build and the harness build cover compile-time integration; a supervised runtime smoke test needs the Docker daemon, database, and model endpoint.                             |
| Full `bun run build` sandbox prewarm       | The Eve sandbox image fails while installing `cryptography`: the truncated download does not match the SHA-256 published by the package index. The lock template is not involved; the harness and web builds pass separately. |
| Live `eve eval` and `pass^3`               | Blocked by Groq HTTP 403.                                                                                                                                                                                                     |
| Defense rehearsal                          | `docs/DEFENSE.md` is written; the live rehearsal is a human activity, not a repository gate.                                                                                                                                  |

## 9. Verdict

The H2 code is type-safe, formatted, unit-tested, and compiles in both the
harness and the web application. The architecture checker and generated-state
check are clean. The name, chain and scenario measurements are reproducible
against the pinned artifact, and the scenario verifier and scorer agree on that
identity.

Two required gates are not green, and neither is caused by this code:

1. `bun run lint:all` stops at an RTL utility in an uncommitted mobile file that
   this change was instructed not to touch.
2. The full `bun run build` fails inside the Eve sandbox image because the
   downloaded `cryptography` wheel does not match its official hash; the harness
   and web code compile separately and both post-merge builds pass (§5).

The agent eval score is still unrun; the model endpoint is the blocker. This
verification does not claim a full green pipeline; it states exactly which
layers are green and which are blocked.
