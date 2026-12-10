# Engineering journal

A running record of what changed, why, and what the measurements said. Dates are
the working dates in this repository; entries are append-only.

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
