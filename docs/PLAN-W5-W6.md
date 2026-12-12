# Week 5 and Week 6 plan

- **Week 5 checkpoint:** Friday 2026-12-11 - update, sources, explainability, tools.
- **Week 6 checkpoint / defense:** Friday 2026-12-18 - agent, platform, submission, defense.
- The two weeks are compressed into one week (2026-12-09 → 2026-12-18).

This is a working checklist. Every open item names the exact command or file, an
owner placeholder, and the evidence that closes it. Read `AGENTS.md` before
starting: no item is closed by disabling a check or by presenting an unverified
claim as measured.

## Closure snapshot (2026-12-11)

The requirement-by-requirement state is `docs/ACCEPTANCE-W5-W6.md`. This
checklist is kept as the working plan; rows are updated where the 2026-12-11
pass changed them. Runtime items that need Docker/Postgres/Neo4j, a model
provider, or a browser were not executed in this environment and are not
claimed. Pharmacist/clinical review is not pursued by owner decision; the
machine annotations stay machine-annotated.

## Baseline (recorded 2026-12-09)

Not re-run on later HEAD. The checklist was last correlated on 2026-12-10
against commits up to `864ab8cb`; rows below marked 2026-12-10 were re-measured
after that correlation.

| Gate                                        | State                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `bun run typecheck`                         | 23/23 packages pass                                                                               |
| `bun run test`                              | 11/11 workspace tasks pass                                                                        |
| `bun run lint:all` / `bun run format:check` | pass                                                                                              |
| `bun run reasoning:scenarios:verify`        | **PASS** against pinned artifact `d13453fd…` / `42a2dd6b…` (48 facts, 486 properties, 0 failures) |
| `bun run reasoning:scenarios:score`         | **12/12 scenarios, 13/13 labels** (`results/score-2026-12-09.json`)                               |
| Benchmark (50 questions)                    | committed; RAG 41/50, GraphRAG 39/50, raw 25/50, oracle 49/50                                     |
| Corpus                                      | 40 medicines, 5 contributing sources, 454 verified document rows                                  |
| Interactions                                | ANSM Thesaurus: 1,697 pairs, 2,086 class memberships                                              |
| Application index `pharmeazor`              | 528 documents, 7,245 chunks, 7,245 vectors, 1,596,326 BM25 postings, 5 sources                    |
| Measurement index `pharmeazor_v2`           | 528 documents, 20,332 chunks, 20,332 vectors, 1,851,252 BM25 postings, 5 sources; not served      |

New evidence recorded on 2026-12-10: register-name evaluation 51 cases
(verdict 100%, top-1 100%, precision 99.3%, 0 silent) in
`tooling/rules/eval/names/results/names-2026-12-10.json`; reasoning chains 7/7
gold sets equal the independent closure; the professor's list exported for 40
medicines; the retrieval index rebuilt from the embedding artifact (7,245
chunks).

Already delivered, do not rebuild: multi-source collection with provenance,
40-medicine list across the three classes, section extraction, clean corpus,
hybrid retrieval, cited answers with the numeric-claim gate, Algerian register
lookup, ANSM interaction lookup, Neo4j graph, 12-scenario reasoning engine,
web and mobile agent screens, Docker/Caddy deployment definitions.

---

## Week 5 (9-11 Dec)

### 1. Update and versions

Owner: `____`

- [x] Decide the light path (display versions only) or the full refresh
      (corpus changed). The corpus is unchanged since 2026-11-20/21, so the
      light path applies; `docs/VERSIONS.md` records every layer.
- [x] Show a version line in the answer: source, authority, publication date,
      collection date, Thesaurus edition (when used), graph build id. The graph
      build id is read from the published entities, carried through retrieval
      diagnostics and agent evidence, and rendered in the web and mobile source
      panel.
- [x] Record one before/after refresh measurement if the corpus is refreshed.
      Not applicable: the corpus is unchanged on the light path.
- [x] Repair the stale embedding artifact before the demo: the context stage
      matches the artifact (`4d7f61db…`), and the artifact was ingested as the
      chunk source (`bun run retrieval:ingest:artifact`): 528 documents, 7,245
      chunks, all embedded and retokenized. The artifact uses chunk-identity
      v1; re-embed with the current v2 chunker before claiming a v2 index.
      `pharmeazor` is the application index and `db:verify` passes; the V2 index
      is separately complete (20,332 chunks / vectors) and measured, not served
      (see `docs/VERSIONS.md`).

Commands:

```bash
# Light path: current provenance
cd tooling/collection-lab
python main.py sources
python main.py report

# Full refresh only if the corpus changed
python main.py verify
python main.py extract
python main.py report
cd ../cleaning-lab
python run.py
cd ../embedding-lab
python run.py embed
cd ../..
bun run retrieval:import:documents
bun run retrieval:ingest:vectors
bun run retrieval:graph:build
bun run retrieval:graph:apply -- --apply
bun run retrieval:graph:verify
```

Acceptance: one answer visibly shows the source date, the collection date, the
authority level and the graph build id; the build id matches the pinned artifact.

### 2. Cite the sources

Owner: `____`

- [x] Fill the 10-question audit below: every claim has a citation, every
      citation resolves to a real passage, no unsourced number.
- [x] Fix any answer that fails before moving on.

Related work landed since the plan: the imposed answer format is enforced
(`f4ce8de7`), the source viewer and annotations exist (`06f76aaa`, `ba80fa45`),
and citations are validated at runtime (`16090e6d`). The audit is now committed:
`docs/citation-policy.md` records 10/10 rows PASS against the committed chunk
artifact, with the verbatim quote and cited chunk id for each row. The two
table-driven tests in `packages/modules/tests/retrieval-citation.test.ts` pin
the numeric projection and the 10 rows.

| #   | Question asked                                                           | Cited chunk id | Source | Authority | Date | Pass?      |
| --- | ------------------------------------------------------------------------ | -------------- | ------ | --------- | ---- | ---------- |
| —   | See `docs/citation-policy.md` for all 10 rows and their verbatim quotes. | —              | —      | —         | —    | 10/10 PASS |

Commands:

```bash
bun run dev            # open http://localhost:3000/agent
bun run test           # citation and numeric-gate tests
```

Acceptance: 10/10 rows pass, or every failure is fixed and re-run.

### 3. Manage versions and conflicts

Owner: `____`

- [x] Display `authorityOverlaps` in the answer: the preferred source plus the
      flagged source, never one silently (`c3265ef`; web and mobile
      `agent-conflicts.tsx`).
- [x] Show `numericDivergence` when two sources give different values.
- [x] Record one real disagreement from the corpus (a medicine where two
      sources give different strengths or doses): the committed annotations are
      derived from the corpus and verified by the disagreement verifier.
- [ ] Exercise the disagreement banner in a live browser. Not run here: no
      Postgres is available, so no screenshot is committed.

Files: `packages/services/src/retrieval/authority.ts`,
`packages/api/src/adapters/retrieval/postgres.ts`,
`apps/web/src/features/agent/components/agent-answer.tsx`,
`apps/web/src/features/agent/components/agent-sources.tsx`.

Acceptance: the UI code renders "disagreement detected - official source
retained - other source flagged"; the annotation record and verifier are the
committed evidence. The screenshot is an owner action, not a repository claim.
Clinical sign-off of the annotations is not pursued.

### 4. Display the trace

Owner: `____`

- [x] Verify the trace shows tool calls, retrieval counts, graph arm status,
      pipeline elapsed time and the final verdict.
- [x] Keep it collapsed by default and readable when opened.
- [x] Show documents and directed relations: validated graph edges,
      deterministic interaction rows and measured source overlaps, grouped in
      the folded trace on web and mobile.

The trace surface exists (`agent-trace*.tsx`, extended by `440cb617`) and folds
by default (`open = expanded ?? streaming` in the web component). The
2026-12-11 pass added the relation projection
(`packages/contracts/src/agent-evidence.ts`), the path parser
(`packages/contracts/src/reasoning.ts`), and the web/mobile relation views.
Unit tests cover the parser and projection; no browser render or screenshot was
possible here because the local stack is unavailable.

Files: `apps/web/src/features/agent/components/agent-trace.tsx`,
`agent-trace-step.tsx`, `agent-trace-call.tsx`, `agent-trace-tag.tsx`,
`agent-trace-relations.tsx`; mobile parity in
`apps/mobile/src/features/agent/components/agent-trace*.tsx` and
`apps/mobile/src/features/agent/model.ts`.

Acceptance: the trace code and tests cover steps, documents and relations; a
screenshot of a two-tool question is an owner action, not claimed.

### 5. At least one real tool

Owner: `____`

All ten tools are already wired to real data. Pick two and record their real
output for the checkpoint:

- [x] `lookup_algerian_registry("DOLIPRANE")` - returns 16 register rows
      (3 shown: `registered`, `withdrawn`, `registered`) with the registration
      status and the register disclaimer (CHK-142, `bun run retrieval:demo-tools`).
- [x] `check_interaction("warfarine", "paracétamol")` - returns
      `ANTIVITAMINES K|PARACETAMOL`, précaution d'emploi (rank 3), edition
      `2023-09`, with the absence notice (CHK-142, `bun run retrieval:demo-tools`).
- [ ] `search_medical_corpus("AUGMENTIN contre-indications")` - returns cited
      corpus chunks but does not yet pass the section check. On 2026-12-12 the
      live service returned 5 cited chunks (DailyMed label, BDPM notice) from
      50 dense / 50 lexical / 30 graph candidates and graph build `ea87ae00…`;
      the CPU reranker was stopped, so fusion order stood and the top chunks
      were dosage, not contraindications. Recorded as observed, not as a pass.

Commands:

```bash
cd tooling/collection-lab && python main.py verify && cd ../..
docker compose --env-file .env.local up -d postgres neo4j
bun run retrieval:ensure-schema
```

Acceptance: two queries with their returned rows (not canned answers).

---

## Week 6 (12-18 Dec)

### 6. Autonomous chaining

Owner: `____`

- [ ] Define and test three end-to-end scripts. Each must use at least two tools
      chosen by the agent, not hard-coded by the caller.
- [x] Document the stop conditions (retrieval budget, depth policy, ambiguity
      stops): `packages/services/src/retrieval/policy.ts` (request limits),
      `packages/modules/src/retrieval/reasoning/path-validation.ts`
      (`REASONING_MAX_DEPTH`), `authority.ts` (ambiguous
      aliases) and `docs/RETRIEVAL.md`.

Suggested scripts:

1. Brand → substance → corpus → answer: "Quelles sont les contre-indications de
   DOLIPRANE ?" (registry resolves the brand, corpus finds the SmPC).
2. Interaction check: "Peut-on associer warfarine et paracétamol ?" (Thesaurus
   level + SmPC passage).
3. Ambiguity: "Pour un patient âgé sous AUGMENTIN, quelles précautions ?"
   (multi-dossier membership must be surfaced, not guessed).

Acceptance: three transcripts with tool sequence, citations and final answer.

### 7. Final platform

Owner: `____`

- [ ] Freeze the UI; no new features after the Week-5 checkpoint.
- [x] Run the full application locally and fix loading/error states. 2026-12-12:
      `bun run dev` reaches `[ghostinit] development processes ready`, `/` and
      `/auth/sign-in` render, and the Playwright smoke suite passes 5/5. Two
      local causes were fixed: the readiness budget for Eve's cold start
      (`apps/web/scripts/start-development.mjs`) and a Postgres role password
      that no longer matched `.env.local` (machine-local, not in git).
- [ ] Check web/mobile parity for the agent surface
      (`apps/web/src/features/agent`, `apps/mobile/src/features/agent`).
      Advanced by `d013469e`, `dd1079b2` (mirrored translations), `a1e4ac3d`
      (mobile sources panel) and `440cb617` (both apps); no complete parity
      check is recorded.
- [x] Verify `/api/health` on a local run: 2026-12-10, HTTP 200,
      `{"status":"ok","time":"2026-12-10T12:06:48.965Z"}`, `nosniff`,
      `strict-origin-when-cross-origin` (observed on the local Node v26.15.0;
      the repository pins Node 24.19.0).
- [ ] Deploy once to the production host.
- [x] Prepare a demo account with a live subscription or admin role:
      `bun run seed:rbac-demo` creates `admin@pharmeazor.local`,
      `subscriber@pharmeazor.local` (Pro) and `guest@pharmeazor.local`; all
      three sign in through `/api/auth/sign-in/email` on 2026-12-12.

Commands:

```bash
bun run build
bun run start:production
# deployment: see docs/DOCKER_DEPLOYMENT.md
```

Acceptance: the three scripts work on the deployed platform, web and mobile.

### 8. Complete submission

Owner: `____`

- [x] Repository at a tagged commit, clean working tree. Closure tag:
      `w5-w6-2026-12-11-closure`; `docs/ACCEPTANCE-W5-W6.md` records the
      requirement status.
- [x] Data bundle: Cloudflare R2 is the delivery channel, recorded in
      `docs/DATA.md` with the bucket manifest. The raw corpus is not in git.
- [x] Journal: `README.md`, `docs/`, `tooling/rules/README.md`,
      `tooling/rules/TEST-RESULTS.md`, `docs/benchmark.md`, this plan, plus
      `JOURNAL.md`, `docs/SUBMISSION.md` and `FINAL-VERIFICATION.md`.
- [x] Professor's list: `cd tooling/collection-lab && python main.py export-list`
      wrote `data/reports/professors_list.csv` for 40 medicines; column E still
      has 1 manual confirmation.
- [ ] Final project report (PDF) assembled from the docs.
- [ ] Reproduce the benchmark from a clean checkout plus the data bundle.

Acceptance: a teammate who did not build the project can restore the data and
run `bun run test` and the benchmark from the submission alone.

### 9. Defense

Owner: `____`

- [x] 10-15 slides: problem, architecture, sources, conflicts, trace, tools,
      benchmark numbers, limitations. Prepared as a Marp deck in
      `docs/DEFENSE-SLIDES.md`.
- [ ] Timed demo of the three scripts.
- [ ] Backup screenshots plus a screen recording.
- [x] Q&A prep: the 12 interface questions, known limits, and why each design
      choice was made. See `docs/DEFENSE.md`.
- [ ] One timed dry run before 2026-12-18.

Acceptance: a full dry run under 20 minutes with the demo working.

---

## Daily schedule

| Day             | Focus                                                               |
| --------------- | ------------------------------------------------------------------- |
| Wed 9           | Freeze scope, assign owners, start the audit and the conflict UI    |
| Thu 10          | Trace view, version line, optional corpus refresh, first dry run    |
| Fri 11          | **Week-5 checkpoint**: sources, one conflict, trace, two real tools |
| Sat 12 - Sun 13 | Report skeleton, slides, data bundle, keep the build green          |
| Mon 14          | Agent chaining scripts, platform cleanup, mobile parity             |
| Tue 15          | Deployment run and health check                                     |
| Wed 16          | Submission assembly: tag, data README, journal, professor's list    |
| Thu 17          | Rehearse end to end, record the backup demo, Q&A                    |
| Fri 18          | **Week-6 checkpoint / defense**                                     |

## Risks

1. **Data handover** is the least defined deliverable. Decide by 11 Dec.
2. **Deployment** must be done on the 15th, not the 17th.
3. **Report writing** is the item most often left to the last night; start it on 12 Dec.
4. Keep the honest limits in the defense: Recall@20 below target,
   contraindication completeness 3-4/9, the Thesaurus frozen at September 2023,
   and the benchmark sign-off being a student's.
