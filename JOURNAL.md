# Engineering journal

A running record of what changed, why, and what the measurements said. Dates are
the working dates in this repository; entries are append-only.

The entries marked **Reconstructed from git history** were written after the
fact from `git log`; they record commit subjects and dates, not measurements
that were re-run. The 2026-12-09 entries onward were written as the work
happened.

## 2026-11-08 — Project genesis

**Reconstructed from git history** (`557c91b`, `502f42d`).

- First commit.
- The agent was upgraded to Eve 1.0.0-rc.6 and wired to OpenRouter.

## 2026-11-12 — Groq model and Docker sandbox

**Reconstructed from git history** (`79c47c2`).

- Switched the Eve model to Groq GPT-OSS 120B and added the Docker sandbox.

## 2026-11-13 — Database, RAG strategy and CI

**Reconstructed from git history** (`e19da3f`, `065df0a`, `7bf8b67`, `93aa847`,
`d769f19`, `7ed5187`).

- Enabled pgvector 0.8.7 on PostgreSQL 18.7.
- Documented the 2026 RAG strategy and updated `AGENTS.md`.
- Split CI into seven independent stages, made every stage runnable from a fresh
  checkout, and added a host Docker-socket probe before the image build.
- Cleared every HIGH and CRITICAL dependency advisory.

## 2026-11-14/15 — Web boundary, billing and the assistant surface

**Reconstructed from git history** (`c2a1ca0`, `e100f17`, `6f05c07`, `e268d3f`,
`a314a4e`, `db17a0b`, `beabd45`, `890dfb8`, `7d0bae3`).

- Asserted the web runtime boundary against the pruned production graph and kept
  the Expo client runtime out of the web graph.
- Billing became one subscription per plan across Stripe, Chargily and manual.
- Rebranded the web app to pharmeazor.
- Moved the corpus pipeline into the `tooling` workspace and added a clean corpus
  pipeline for the PHARMEAZOR sources.
- Rebuilt the agent workspace as a dedicated assistant surface with cited
  answers, conversation history and a plans page; kept the agent route behind
  the session guard in production.

## 2026-11-17 — Wallet billing and the harness rename

**Reconstructed from git history** (`ac55028`, `851eb9b`, `bdbb301`).

- Added wallet billing, unified the assistant, and renamed the agent app to
  `harness`.
- Regenerated `bun.lock` so Linux Bun 1.4.4 could install it.
- Reviewed the unpatched picomatch ReDoS by exact advisory.

## 2026-11-19 — Repository housekeeping

**Reconstructed from git history** (`19c0d3d`, `ce8f756`, `fd651fd`).

- Brought the retrieval-lab tooling source into the main repository.
- Added `Main_Arch` to `.gitignore` and fixed the naming.

## 2026-11-20 — Collection run, cleaning-lab rename, hybrid retrieval

**Reconstructed from git history** (`598f286`, `1c00569`, `ea67693`, `957e246`,
`01c7de9`, `7416cba`, `3d4aa15`) and the collection timestamps in
`docs/data/corpus-funnel.json`.

- The corpus collection recorded in the funnel ran: `SANTE_MSP` at 12:53, `BDPM_FR`/`DAILYMED`
  from 12:59, `ANPP_RCP` from 13:01, through 15:30. Robots/terms checks were
  logged the same day; for `SANTE_MSP` the manual download preceded the robots
  check and the terms review is still pending (see `docs/SOURCE-COMPLIANCE.md`).
- Replaced the corpus workspace with `cleaning-lab`, finished the retrieval-lab
  rename, and upgraded to Bun 1.4.5.
- Added hybrid corpus retrieval and uploaded raw files to Cloudflare R2.
- Moved auth screens under `/auth` and added Turnstile.
- Fixed cleaning-lab grouping of documents by medicine and notice type
  (`01c7de9`).
- Kept the concentration denominator when extracting strengths (`7416cba`).

## 2026-11-21/22 — Benchmarks, embedding lab and BGE-M3

**Reconstructed from git history** (`2a3a311`, `6a828ed`, `20d9a2d`, `4dbd13e`,
`35b04ba`, `ab1ae3e`, `6eb9864`, `99c958e`, `38e1934`, `ad0571e`, `2d33cf0`,
`6124691`, `44c7e90`, `4a2074f`).

- Ingested the Pharm'Net register and added contextual chunking.
- Scaffolded `packages/benchmark`, added a Groq client and numerical
  extraction/comparison, and drafted the 50-question trilingual dataset with an
  oracle arm.
- Built the BGE-M3 embedding lab, mirrored its output to R2, served BGE-M3
  through TEI and imported precomputed vectors.
- Carried publication, collection and extraction dates into citations, expanded
  Algerian brand names to their substance, and answered register questions from
  a deterministic lookup.
- Audited the gold data, added the pharmacist sign-off sheet, and finalized the
  signed-off v1 baselines; 2026-11-23 resolved the pharmacist REVISE rows and
  refreshed the baselines.

## 2026-11-25/27/28/29/30 — Retrieval gate, knowledge graph, agent surfaces

**Reconstructed from git history** (selected commits).

- 2026-11-25: added the RAG arm and the deterministic retrieval gate
  (`376c31c`, `64e70cf`), and imported the precomputed BGE-M3 artifact from R2
  (`e26a472`).
- 2026-11-27: characterized the chunker and pinned the chunk-id grammar
  (`3177175`), drafted the KG schema (`bc23cfe`), added the graph-evidence
  chunking profile (`fb949cf`), candidate entity extraction (`c382f3b`),
  relationship extraction (`72f7ba0`), entity linking (`3842871`), and
  approval-gated Neo4j population (`9174675`) with a Neo4j Compose service
  (`dee5165`); registered five benchmark arms (`3385616`).
- 2026-11-28: added the disabled-by-default graph evidence arm (`ea3594c`),
  offline KG validation and evaluation (`fd8cacf`, `ecf4f5e`), then made the
  register KG the default third arm (`d90ae10`); added conversation persistence
  (`5d30a5b`), Markdown answers (`ac3c1c1`), the public landing page with a
  subscription-gated agent (`55b315a`), admin/RBAC demo accounts (`bb222cd`,
  `2adfe64`) and the profile page (`a6f67c8`).
- 2026-11-29: chunk identity, V2 evidence gold and an HNSW depth fix
  (`dcd84f2`); scored the graph arm against its hybrid twin (`774aa44`);
  fixed nDCG to score at the retrieved rank (`f502e23`); showed reasoning and
  harness calls above each answer (`1fdc7ba`); attached files by picker or drop
  (`35d5f72`).
- 2026-11-30: chunk-identity-v2 with section isolation and a read-only preview
  (`b64fd65`), the single-chunker retrieval plan (`6cc0708`), weighted fusion
  policies with pool metrics and fate diagnostics (`c8783f2`), and the
  dense/sparse/RAG/RAG-graph comparison on the same 50 questions (`c6d3324`).

## 2026-12-02/03/04/05/06/07 — Reasoning, evidence publication and the v1 benchmark

**Reconstructed from git history** (selected commits).

- 2026-12-02/03: corrected benchmark reporting (`16c2ccc`); added the reasoning
  scenarios and synthetic fixtures (`591f0a0`) with a verification script
  (`0e9e169`).
- 2026-12-04: built the graph reasoning API path (`17823a3`, `1923a2a`,
  `e5348a8`, `f5174e0`, `1fbf904`, `f66bfb7`), the reasoning validators,
  evidence audit and conclusion engine (`8ad6710`), one-to-four-hop path
  support (`48a42a0`), and the verified-evidence pipeline with its agent tool
  (`d225534`); patched dompurify and repaired the supply-chain audit policy
  (`8428711`, `0c26034`).
- 2026-12-05: published the U-09 evidence-attachment lifecycle (`7584b0f`,
  countersigned in `7764c01`), applied the approved evidence population
  (`fb5db53`), published mentions and populated the hybrid index (`b06e95e`),
  bridged the deterministic conclusion engine into verified reasoning
  (`e7bb534`), consolidated the Compose stacks and added GHCR CD (`7675ad3`),
  renamed the collection lab (`3ddc181`) and removed the legacy chat surface
  (`0e13407`).
- 2026-12-06: published the v1 five-arm benchmark and audits (`b4b4cd9`),
  bounded graph reads and enabled local dense retrieval (`63bfc8e`), rotated
  Groq keys and bounded run waits (`94d1433`), added public share links
  (`a34e671`), recorded why the CPU reranker stays disabled (`6c8d9f2`), and
  pinned esbuild/minimatch to clear the audit (`f466e1f`).
- 2026-12-07: enabled scenario scoring without owner approval (`66187f3`).

## 2026-12-09 — H0/H1: corpus, citations, and the reasoning baseline

**Commits:** `16090e6`, `6fe1864`.

- The corpus pipeline is the fixed chain from `AGENTS.md`: extract, chunk,
  contextualise, embed and index, hybrid retrieve, rerank, compose, cite.
  Ingestion runs offline; the request path never parses a document.
- Citation validation moved into code. A cited chunk id that was not in the
  retrieved candidate set is a hard failure, and every numeric claim is checked
  against the cited passage before display. The model is not the validator.
- The hybrid retrieval record, per-source funnel, and missed questions are in
  `docs/benchmark.md`, `docs/sources.md`, and `docs/retrieval-failures.md`.
- The 12-scenario reasoning bundle is recorded against the pinned
  `d13453fd...` artifact, which `retrieval:fetch:graph` materializes and
  validates. It passes 12/12 scenarios and 13/13 labels
  (`identityMatchesPin: true`, `provisional: false`).
- The 7-scenario multi-hop chain dataset passes 7/7 exact set matches with micro
  P/R/F1 = 1. Gold targets are a source-derived set closure, not relevance
  judgements; the manifest says `pending_human_spot_check`.

## 2026-12-09 — H2: agent trajectory evals and session limits

- Added `platform.limits` to `apps/harness/agent/agent.ts`: 1M input tokens,
  128k output tokens, $1 per session, 24h idle timeout.
- Added an agent-wide read-only approval policy. `bash`, `edit_file`,
  `write_file`, and any tool with `destructiveHint: true` are denied with a
  reason; a tool that writes, sends, or spends never runs unattended. Approval
  parking was rejected because the web facade has no interaction-response
  operation, so a parked turn could never be answered.
- Added `apps/harness/evals/`: nine trajectory evals plus fixtures. The suite
  checks the imposed four-part answer shape, citation presence, the numeric
  check, the confidence stamp, abstention on an empty corpus, and that an
  injection inside a retrieved document stays data. Tool stubs make the suite
  deterministic; the model still needs Groq.
- `docs/AGENT-EVALS.md` records the scenario table, the stub contract, the
  `pass^k` method (`--repeat 3`), and what the suite does not prove.
- **Not run:** the live-model pass. `GROQ_API_KEY` is present but Groq returned
  HTTP 403 in this environment; the run is pending the operator unblocking it.

## 2026-12-09 — H2: closed-template multi-hop chains

- Added `planReasoningChain` and `executeReasoningChain` in
  `packages/modules/src/retrieval/reasoning/chain.ts`: four closed templates, a
  bounded beam executor over a `ChainStepReader` port, truncation diagnostics
  that never claim a total, and independent evaluation helpers.
- Added the Neo4j reader in
  `packages/api/src/adapters/retrieval/graph-chain.ts`. It expands one directed
  edge per step and enforces the publication/review/observation gate.
- Fixed a live Cypher bug found by the first measurement: the returned map alias
  `edge` shadowed the relationship in `ORDER BY`. The column is now
  `relationship`.
- Measured 7/7 exact set matches, micro P/R/F1 = 1, 150 TP, 0 FP/FN, 0
  truncated, median 97.7 ms, max 250.4 ms, against the live graph applied from
  the pinned `d13453fd...` artifact. The defaults were raised after
  measurement: beam 512, expansion 2,000, node budget 20,000.
- The user-facing chain cap stays at two hops; the library supports four. The
  chain gold set is reported separately from the 12-scenario bundle, because a
  three-hop traversal is not a relevance judgement.

## 2026-12-09 — H2: register-name resolution, 51 names

- Added the deterministic resolver and equivalence model in
  `packages/modules/src/retrieval/kg/name-resolution.ts`. Stages: canonical id,
  ATC, registration, exact label/alias, substance spelling siblings, compact
  brand key, ingredient key with salt/hydrate folding, organisation key, then a
  bounded fuzzy pass that keeps close rivals visible in `nearMatches`.
- Fixed the resolver against the live register: multi-token strengths
  (`3MG/ML`, `1,5MUI/250MG`), form qualifiers (`gastro-resistant`, `à libération
  prolongée`), trailing bare qualifiers, salt and hydrate suffixes (`besilate`,
  `axetil`, `arginine`, `hemihydrate`, `sesquihydratee`), and the two register
  spellings of clavulanate.
- Built the fixture from the artifact, not from the resolver: 51 queries across
  brand, variant, DCI, salt, combination, ATC, registration, typo, conflict, and
  not-found categories, plus 12 equivalence closures. An independent verifier
  re-derives every expected set and checks the artifact and dataset hashes.
- The first gate replay exposed a verifier divergence: its local form and salt
  tables grouped the 1,034 products into 383 groups while the generator and the
  resolver both produced 377. The 12 committed equivalence samples happened to
  agree, so the verifier passed while reporting a partition it did not actually
  share. The verifier now uses the same form and base-substance semantics,
  independently coded, and reports 377 groups (188 multi-product);
  `names:verify` still passes.
- Two fixture corrections came out of the run, and both are worth recording:
  `NEXOPAN` is one edit from both `NEXOPAIN` and `NEXORPAN`, so it belongs in
  the conflict category, not the unique-typo category; and the salt cases whose
  query exactly names one register row are `resolved`, not ambiguous.
- Measured: verdict 100%, top-1 100%, exact set 100%, silent resolutions 0,
  false resolutions 0, equivalence 12/12 with P/R/F1 = 1. The exact-fold
  baseline scores 72.5% verdict, 76.6% top-1, and 74.4% exact set. Recall@3 is
  96.1% because two ambiguous cases have four to six legitimate presentations.
- **Known limits:** `cefuroxime axetil` ranks plain `CEFUROXIME` third, so
  precision@3 is 2/3 on that case; the fixture is not pharmacist-reviewed; and
  the scored reasoning path still uses its own exact-fold resolver, so this
  work is a measured library feature until that path is migrated.

## 2026-12-09 — H2: submission package and gate replay

- Added `docs/SUBMISSION.md` as the requirement-to-artifact map and
  `docs/DEFENSE.md` as the demo and Q&A sheet.
- Replayed the repository gates on 2026-12-09. `typecheck`, workspace and
  root formatting, the test suite (1,259 pass, 1 skipped, 0 fail), and
  `ghostinit check` all pass. `lint:all` passes its pre-RTL stages and stops at
  the RTL scan, which flags an uncommitted
  `apps/mobile/src/lib/i18n.tsx:51` `left-to-right` utility; that file is part
  of the in-flight mobile work. The two later lint scripts (animations,
  server-only) pass when run separately.
- The full `bun run build` did not finish. It failed while Eve prewarmed the
  sandbox Docker image: `pip` timed out reading `cryptography` from
  `files.pythonhosted.org` at roughly 8 kB/s. The failure is the package
  download, not the build. `eve build --skip-sandbox-prewarm` succeeds, and the
  Next.js production build succeeds with 47 routes.
- `reasoning:scenarios:verify` passes against the pinned `d13453fd...` artifact
  after `retrieval:fetch:graph` materialized and validated it; the 48 facts,
  486 properties, 220 comparisons and 9 expected warnings reproduce.
  `names:verify`, `names:measure -- --assert`, `reasoning:chains:verify`,
  `reasoning:chains:measure` and `ghostinit sync --check` pass.
- **Not delivered in H2:** the full sources panel and its mobile parity, document
  version tracking, the 10 annotated disagreements, the 20-notice extraction
  recall number, json-render, and the defense rehearsal. The first four need
  either the in-flight mobile/web work to land or a pharmacist to annotate real
  documents; json-render needs an approved, pinned dependency and is not worth a
  silent adoption.

## 2026-12-09 — H2: post-merge replay

- Merged `origin/main` (`872f5c0`) as `27b1576`. The merge brought the
  re-pinned artifact, the authority-overlap contracts, the W5/W6 plan,
  `docs/VERSIONS.md`, and the RS-06 fix.
- Re-materialized `d13453fd...` / `42a2dd6b...` with `retrieval:fetch:graph`.
  The fetch now derives the sibling `manifest.json` from the validated artifact,
  so a fresh checkout can fetch and apply without running the builder. Applied
  45 statements and removed 131 stale nodes/edges; `graph:verify` reports
  `ok: true`, 0 mismatches and 0 lifecycle violations.
- Re-ran the measurements: scenarios 12/12 and 13/13, chains 7/7 exact with
  median 97.723 ms and maximum 250.351 ms, names unchanged (51 cases, 377
  groups), tests 1,266 pass / 1 skip / 0 fail (the earlier 1,259 predates the
  merge), typecheck 23/23, workspace format 25/25, root format 1,740 files,
  and pinned `ghostinit check` 0 findings with `sync --check` in sync.
- The full `bun run build` still fails in the Eve sandbox image, but the cause
  is now precise: pip 25 enforces the `#sha256` published by the package index
  for the `cryptography` wheel, and this network truncates the 4.8 MB download
  at about 2.5 MB. The lock template is not involved, and the hash check must
  not be disabled. The harness and web builds pass separately.
- `lint:all` still stops at the pre-existing RTL utility in
  `apps/mobile/src/lib/i18n.tsx:51`; that file is not part of H2. The live agent
  eval run remains blocked by Groq HTTP 403.

## 2026-12-09 — CI: first pushed run

- Committed the H2 tree plus the in-flight mobile/web refactor as `a1ae545` and
  pushed `main` to `origin`. Seven CI jobs passed: Supply chain, Generated
  state, Tests, Database, Containers, Retrieval gate and **Build** — the Build
  job ran the full `bun run build`, including the Eve sandbox image prewarm, so
  the local `cryptography` hash mismatch is confirmed as this network's package
  delivery and not the repository or the lock template.
- Static analysis was the only red. Its first stage, the repository whitespace
  check, flagged trailing spaces in two cleaning-lab fixtures added in
  `c4b5df7`; the parser strips every line, so the spaces were noise. They were
  trimmed and all 10 `test_thesaurus` cases still pass.
- The RTL scan would also have failed on `apps/mobile/src/lib/i18n.tsx:51`: the
  hit is the prose phrase "left-to-right" in a JSDoc comment, not a utility
  class. The comment now says "LTR"; no rule or threshold changed.
- The follow-up commit fixes both findings, and `lint:all` now passes end to end
  (23/23 typecheck) alongside the workspace and root format checks. Its CI run
  is the remaining check.

## 2026-12-09 — sources panel parity

- Moved the corpus evidence projection into
  `packages/contracts/src/agent-evidence.ts` (pure, no React, no network) so web
  and mobile read the same retrieval wire with the same citation, numeric and
  conflict rules. `apps/web/src/features/agent/evidence.ts` is now a thin
  message adapter; mobile projects the same evidence from Eve's trace.
- Mobile now renders the sources panel the web already had: exact excerpt with
  an expandable full passage, authority badge, regulator publication date,
  collection date, cited/uncited state, the measured conflict banner with the
  resolution rule, and a grounding banner for unknown citations or unsupported
  numbers. Trace rows also name the measured relation count, matching web.
- Mobile catalogs gained the 21 missing agent keys in EN/FR/AR. Tests cover the
  shared contract through the web adapter and the mobile trace projection
  (mobile 32 pass / 7 files; web 76 pass / 11 files).
- Updated `docs/SUBMISSION.md` (B5 display built, annotation record still
  missing; B6 sources panel delivered on both surfaces, document-version view
  still missing) and `docs/RETRIEVAL.md` to name the shared projection.
- Gates: `bun run test` 11/11 tasks, `lint:all` 23/23, workspace format 25/25,
  root format 1,747 files, pinned `ghostinit check` 0 findings and
  `sync --check` in sync. CI run `48420024841` then passed all eight jobs on
  `a1e4ac3`, including the full build and Eve sandbox prewarm.

## 2026-12-10 – generative answer surface with json-render

- Added the shared answer-UI contract in `packages/contracts/src/agent-ui.ts`:
  the closed block catalog (10 semantic blocks, no HTML/Markdown escape hatch),
  the (a)–(d) parser that keeps the letters while labels are localized, a
  deterministic spec builder from the validated answer and evidence, and a
  semantic validator (known chunk ids, ANSM rank 1–4, mandatory absence notice,
  bounds, forbidden props).
- Extended the evidence projection with the register and interaction lookups
  (`lookup_algerian_registry`, `check_interaction`): rows now produce evidence
  even without a corpus search, their text feeds numeric validation, and a
  "not listed" lookup without the server absence notice is dropped rather than
  presented as a clearance.
- Web and mobile both render the spec through json-render 0.24.0 (pinned
  exact) behind a double gate: the semantic validator, then the catalog
  validator. A spec that fails either check falls back to the validated prose.
  Interactive controls stay outside the renderer, and the model never authors
  layout.
- Mobile parity: the answer bubble is wired to the React Native renderer and
  the source panel gained cited-link rows; `agent-conversation.tsx` was split
  so the bubble lives in `assistant-bubble.tsx` and stays under the 150-line
  architecture limit.
- Tests: shared parsing/building/validation (EN/FR/AR, injection-as-prop,
  closed vocabulary, citation membership, rank, absence, bounds) plus the
  registry/interaction evidence projection on both adapters. Web 102 pass /
  12 files, mobile 34 pass / 7 files.
- Gates: `lint:all` 23/23, workspace format 25/25, root format 1,776 files,
  root test 11/11 tasks, pinned `ghostinit check` 0 findings and
  `sync --check` in sync. The full build is delegated to CI; the local sandbox
  prewarm is network-blocked.

## 2026-12-10 – source documents, versions and annotation persistence

- The source viewer is end to end: `retrieval_source_files` maps a clean
  document to its original collected file (imported from the collection
  metadata), and the authenticated `/api/agent/documents` route resolves
  chunk → artifact → document → stored object. Bytes come from the mounted
  corpus or from R2 under `collection-lab/raw/`, with a bounded ranged read,
  realpath-confined local reads and a PDF magic-byte check. HTML/XML/JSON are
  served as sandboxed plain text; only genuine PDFs render inline.
- Document versions: `retrieval_document_versions` archives every superseded
  row inside the same transaction as the live upsert, keyed by artifact and
  content hash; `retrieval:document-history` reads it.
- Annotation persistence: `retrieval_annotation_layers` stores one bounded,
  base64-envelope JSON layer per user and artifact, and the
  `/api/agent/documents/annotations` route reads and writes it behind the
  session and origin checks. The web viewer restores it once and saves only on
  an explicit action (never optimistically); a failed load disables saving
  instead of overwriting unseen notes.
- Hardening from the security reviews: retrieval-time injection re-scan,
  server-side attachment validation with safe file names, source URL scheme
  checks on both surfaces, non-ASCII attachment names, and the dead GET routes
  removed.
- Tests: handler branches with injected dependencies, annotation envelope
  round-trip and bounds, grounding decisions, version archiving. Web 121 pass
  / 14 files, mobile 35 pass / 7 files, api 56 targeted passes.

## 2026-12-10 – first real agent eval run

- The harness channel now accepts Eve's own loopback-only `localDev()` auth
  beside the proxy Basic credential, so `eve eval` can reach a local agent;
  production requests still authenticate only through the proxy.
- The full suite ran against the real model: `smoke` and
  `out-of-scope-refusal` passed, and the latter passed 3/3 repeats. The other
  eight evals stub their tools, and Eve 1.0.1 permits tool stubs only for a
  Vercel OIDC service caller, so no suite-wide `pass^3` is claimed.
- The retrieval gate now fails on a missing baseline, refuses a trace whose
  config or identity changed, and keeps gating a metric that disappeared.
- Docs that still said "Groq HTTP 403" or "9 evals" now report the measured
  partial scope instead.

## 2026-12-11 – Week 5 closure: trace relations and version comparison

- The reasoning wire gained an optional, strictly parsed `path`:
  `packages/contracts/src/reasoning.ts` validates nodes and relations, rejects a
  relation that does not join its endpoints, and the modules project the same
  path into both the model and fallback payloads (`reasoningTracePath`). The
  harness client keeps the relation order from the validated response.
- `AgentEvidence` now carries a bounded, deduplicated relation list built from
  three deterministic sources: validated graph edges from the reasoning path,
  interaction rows from the Thesaurus lookup, and measured source overlaps.
  Model prose never creates a relation. Web and mobile group the list in the
  folded trace, graph edges first, and the mobile answer bubble consumes the
  same projection.
- Node labels prefer the specific field (`brand`, `dci`, `title`,
  `medicineId`) over a generic `label`, so a trace row names the medicine
  instead of repeating a coarse node kind.
- Document versions gained a side-by-side comparison on web and mobile: choose
  any two snapshots, including the live document, and read the archived
  Markdown of each side with the measured added/removed line counts. The
  comparison is display-only. An as-of view is still not delivered because the
  archive stores supersession time but no validity interval.
- `docs/ACCEPTANCE-W5-W6.md` records the requirement-by-requirement verdict,
  and the submission, defence, versions, extensions and conflict docs were
  brought in line with the code. Clinical sign-off is stated as not pursued;
  the annotation identity string is preserved as data, not as a pending task.
- The 15-slide Marp deck was exported to `docs/Pharmeazor-defence.pptx` with
  `bun x --bun @marp-team/marp-cli@4.5.1`; the container tests clean.
- Gates on this tree: `format:check` 25/25, `lint:all` 23/23 typecheck tasks,
  `test` 11/11 workspace tasks (web 175, mobile 70, modules 471, api 391,
  benchmark 291 pass + 1 skip, harness 180, services 203), `build` 2/2
  (web and mobile; the Next build reported two dynamic-fs tracing warnings in
  unchanged source-document code), `ghostinit check --json` success with one
  pre-existing MEDIUM finding about a Playwright import in a mobile e2e
  artifact script.
- Not run here: the live `/agent` walkthrough, database-backed retrieval, and
  browser screenshots. Docker/Postgres/Neo4j are unavailable in this
  environment; the acceptance matrix marks those checks as owner actions or
  not run rather than claiming them.

## 2026-12-12 – local stack runs end to end; Thesaurus and schema restored

- `bun run dev` failed on this machine with `Eve process did not listen on
  127.0.0.1:4274`. Eve's development build needs about 45 s to bind its port
  here, while the supervisor aborted at 30 s. The readiness budget is now 120 s
  (`apps/web/scripts/start-development.mjs`), with
  `GHOSTINIT_STARTUP_TIMEOUT_MS` still overriding it per machine. `bun run dev`
  reaches `[ghostinit] development processes ready`; `/api/health` returns 200
  and the Playwright smoke suite passes 5/5.
- Two Docker volumes still carried the passwords from an earlier `.env.local`.
  The Postgres role password was aligned in place and Neo4j's was reset on the
  existing volume; neither volume was recreated. The database still holds 7,245
  chunks, and `retrieval:graph:verify` reports the same deterministic projection
  (3,156 nodes, 12,676 edges, `RouteOfAdministration` 0, 0 lifecycle
  violations).
- The `retrieval_interactions` table and the other retrieval tables outside the
  Drizzle registry were absent on this database. `bun run
  retrieval:ensure-schema` added them, then the ANSM Thesaurus was re-parsed
  from the three official PDFs (referential SHA-256 `0db64c85…`,
  `thesaurus-parser-v1`) and imported with `--prune`: 1,697 pairs, 2,086 class
  memberships, 18 medicines matched, 2 entries skipped for an unreadable level.
  `bun run retrieval:demo-tools` now returns the `ANTIVITAMINES K|PARACETAMOL`
  precaution (rank 3) instead of the empty-table absence path.
- A live hybrid call for `AUGMENTIN contre-indications` returned 50 dense, 50
  lexical and 30 graph candidates, fused to 50 and cut to 5 cited chunks with
  graph build `ea87ae00…`. The CPU reranker is stopped, so `rerank` is `failed`
  and the pipeline kept fusion order; the top chunks were dosage rather than
  contraindication sections. The call is recorded as observed, not as a
  relevance pass.
- `/agent` stayed on its loading shell because this database predated four
  additive schema changes: `eve_agent_sessions.title` and `updated_at`,
  `checkouts.subscription_grant_completed_at`, and the `agent_ai_usage` and
  `agent_conversation_shares` tables. `drizzle-kit push` cannot repair this
  database: it plans to drop the billing and legacy `kg_*` tables that sit
  outside the Drizzle registry, and `--tablesFilter` filters introspection, not
  the plan, so it tried to recreate every table. The four additions were
  generated from the schema, applied to a restored clone, confirmed drift-free
  there, then applied to the live database. `/agent` renders and
  `e2e/agent.spec.ts` passes 9/9 with 1 skipped under one worker; the two-worker
  run is flaky because on-demand Turbopack compilation exceeds the 30 s heading
  budget. The history spec now checks an already-open sheet before re-clicking
  its trigger.
- Host limits, not code: CPU TEI needs 17–32 s per query embedding and the graph
  arm 6–27 s while Metro and Neo4j compete for the 7 GB VM. The committed trace
  and baseline remain the quality gate.
- Open item: the Neo4j instance still holds the 2026-12-05 extracted-candidate
  population (23,444 evidence rows, 1,746 nodes) imported under an approval that
  `tooling/rules/approvals/graph-population/approval.json` now marks
  `superseded`; the imported approval hash `17a15863…` matches neither the
  artifact copy nor the committed copy. The registry projection is unaffected,
  but the graph arm can still serve those historical evidence rows, so the owner
  must either re-approve the exact current artifacts or remove the population
  before the demo.

## 2026-12-12 – production backups: pgBackRest PITR + weekly logical/Eve sets

- Decision (owner-approved): PostgreSQL runs in-stack in
  `compose.production.yml` (new `postgres` service) with pgBackRest 2.60.1
  PITR to the existing R2 bucket under `prod/` (~28-day window, RPO about a
  minute of WAL), plus weekly age-encrypted logical `pg_dump` exports and
  Eve workflow-volume snapshots tied together by backup-set manifests
  (`scripts/db-backup.ts`, `bun run db:backup`). Neo4j stays external: the
  registry projection is rebuilt from PostgreSQL on restore; only the
  candidate layer is archived (`prod/graph-artifacts/`). Redis, Caddy
  certificates, and uploads (already R2) are excluded deliberately.
- Image and pipeline: `docker/postgres/Dockerfile` pins
  `pgbackrest=2.60.1-1.pgdg13+1` and `age=1.2.1-1+b5` beside pgvector 0.8.7;
  the archive wrapper skips cleanly until the operator creates
  `pgbackrest.conf`. CI asserts the pins and publishes
  `ghcr.io/<owner>/<repository>-postgres:<sha>` beside the app image; CD
  pulls it and runs a fail-closed pre-deploy backup via
  `docker/backup/run-backup.sh` (systemd timers for full/diff/check/verify/
  weekly/drill). Runbook: `docs/BACKUP.md`.
- Rehearsals (local Docker + mock S3): PITR lab restored a row deleted
  after the target time (post-delete row absent, promoted, vector 0.8.7);
  `db:backup put/set/list` and `verify-logical` passed (vector present,
  6 tables, repo `db:verify` passed, ~5.1 s on the lab database); wrapper
  skip without config verified (`failed_count=0`, loud log line).
- Open items: production is not hosted yet, so the one-time operator setup
  in `docs/BACKUP.md` (7-day bucket lock, lifecycle backstops, age/cipher
  escrow, `pgbackrest.conf`, timers) is still pending. The full
  `run-backup.sh` mode rehearsal (weekly Eve pause, drill, in-place
  `restore-pitr`) did not complete. The attempts were still useful: they
  reached stanza-create and exposed two real bugs, both fixed — Compose
  `-c"wal_level=replica"` items passed literal quotes to Postgres
  (`FATAL: unrecognized parameter ""wal_level"`, verified fixed in the
  parsed command list), and pgBackRest requires `repo1-path` to begin
  with `/`. Later attempts were blocked by local Docker Desktop
  instability under host disk pressure (C: fell to 0.2 GB free; daemon
  networking flakes, engine deaths, a stale fallback lockdir from killed
  runs); shell syntax is checked (`bash -n`) — re-run the lab3 rehearsal
  on a healthy Docker host before trusting the timers unattended. Residual risk recorded in
  `docs/BACKUP.md`: the reused bucket's static R2 token scopes to the
  bucket, not the `prod/` prefix.
