# Submission

Pharmeazor is a French-language medicine assistant for pharmacy staff. It
answers questions about 40 core medicines across three therapeutic classes with
cited passages, an imposed four-part answer format, and a fail-closed numeric
check. The corpus is the Algerian public register, ANPP product documents, and
institutional interaction references. The domain rule is fixed: the system does
not prescribe, does not diagnose, and never displays information without a
source.

This file maps the course requirements to the artifacts in the repository and
states what is measured, what is partial, and what is not delivered. The honest
limits are part of the submission.

## Start here

| Need                   | Command or path                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Install                | `bun run install:verified`                                                                                                 |
| Development stack      | `bun run dev`                                                                                                              |
| Production-style start | `bun run start:production`                                                                                                 |
| Repository gates       | `bun run typecheck`, `bun run lint:all`, `bun run format:check`, `bun run test`, `bun run build`, `ghostinit check --json` |
| Retrieval benchmark    | `docs/benchmark.md`                                                                                                        |
| Reasoning scenarios    | `docs/reasoning-evaluation.md` §2                                                                                          |
| Multi-hop chains       | `docs/reasoning-evaluation.md` §12                                                                                         |
| Name resolution        | `docs/name-resolution-evaluation.md`                                                                                       |
| Agent evals            | `docs/AGENT-EVALS.md`                                                                                                      |
| Gate replay            | `FINAL-VERIFICATION.md`                                                                                                    |
| Engineering log        | `JOURNAL.md`                                                                                                               |
| Demo and defence       | `docs/DEFENSE.md`                                                                                                          |

## Requirement map

### B1 — Collect several sources and keep provenance

**Status: delivered; collection is replayable, the corpus is smaller than the
full register.**

- Collection lives in `tooling/collection-lab/`. It discovers, downloads, and
  validates documents into `tooling/collection-lab/data/`, with a shared R2
  transfer path. The application never imports it.
- Per-document provenance is carried through cleaning, chunking, and retrieval:
  source id, source URI, language, authority level, collection date, and content
  hash.
- `docs/sources.md` records the per-source collection table and the corpus
  funnel. `docs/ACL-TRUST.md` records access and trust decisions. Robots and
  terms-of-use decisions are recorded before collection.
- The cleaning stage stops at clean Markdown plus an import manifest; it never
  parses a document in the request path.
- **Limit:** coverage is the corpus committed in this checkout, not every
  registered product. The official nomenclature forbids automated access and is
  handled manually.

### B2 — Extract useful sections

**Status: partial. Extraction is implemented; the 20-notice recall number is not
measured.**

- The sandbox extractor in `apps/harness/agent/tools/extract_document.ts` reads
  PDF, Word, and spreadsheet documents outside the request path.
- The cleaning pipeline preserves original sentences and section structure;
  section taxonomy and chunk identity live in
  `packages/modules/src/retrieval/`.
- **Not delivered:** the manually verified 20-notice section-recall number. It
  needs a pharmacist or a trained annotator to mark sections in real notices.
  Inventing the labels would produce a number that means nothing.

### B3 — Normalize medicine names

**Status: delivered and measured.**

- `packages/modules/src/retrieval/kg/name-resolution.ts` resolves a brand, DCI,
  ATC code, registration number, spelling variant, or typo to a bounded
  candidate list, and flags close names instead of guessing.
- `findEquivalentProducts` groups products by base substance + dosage + form.
- 51 queries and 12 equivalence closures are committed in
  `tooling/rules/eval/names/`. An independent verifier re-derives every answer
  from the register artifact.
- Measured on 2026-12-09: verdict 100%, top-1 100%, exact set 100%, silent
  resolutions 0, false resolutions 0, equivalence 12/12 at P/R/F1 = 1. The
  exact-fold baseline scores 72.5% / 76.6% / 74.4%.
- **Limit:** the fixture is `pending_human_spot_check`, and the production
  reasoning adapter still uses its own exact-fold resolver. See
  `docs/name-resolution-evaluation.md` for the full result and the third-slot
  salt-ranking weakness.

### B4 — Answer pharmacist questions with evidence

**Status: delivered for retrieval and citation; the model run is blocked in this
environment.**

- Hybrid retrieval is implemented as specified: dense `pgvector` + BM25 + RRF +
  cross-encoder reranking, with an optional published-graph arm. The pipeline
  and its evidence are in `docs/RETRIEVAL.md` and `docs/benchmark.md`.
- The 50-question benchmark compares five arms on the same questions. Its
  `rag-rerank` prompt arm answers 41/50 correctly (82% at answer level); raw is
  25/50. This is the benchmark harness over the recorded retrieval trace, not the
  Eve agent. The full table, denominators, and reproduction steps are in
  `docs/benchmark.md`.
- Citation validation is code, not prompt text: a cited chunk must be in the
  retrieved candidate set, and a number must appear verbatim in the cited
  passage or the answer is blocked.
- The imposed answer format — (a) short answer, (b) explanation, (c) sources
  with authority and collection date, (d) confidence and limits — is required by
  the harness instructions and checked at runtime by the `citation-guard` hook
  (one corrective continuation), with the shared parser in
  `packages/contracts/src/agent-ui.ts` unit-tested.
- **Partial:** a local run on 2026-12-10 passed the two stub-free evals
  (`smoke` and `out-of-scope-refusal`; the latter 3/3 repeats). The eight
  stub-based evals cannot run locally because Eve 1.0.1 permits tool stubs only
  for a Vercel OIDC service caller. `docs/AGENT-EVALS.md` records the scope.

### B5 — Reconcile sources

**Status: partial — the display is built, the annotation record is not.**
The retrieval layers measure cross-source overlaps and classify them
(`numeric`, `complementary`, `opinion`, `freshness`, `authority`); the web and
mobile surfaces show both passages, the authority levels, and the rule that
retained one source. What is missing is the required record of **10 real,
pharmacist-annotated disagreements** and the retained-source decision log. This
needs real document pairs and a pharmacist's judgement, not generated examples.

### B6 — Interface and test set

**Status: partial.**

- The web app is a Next.js 16.4.6 App Router application with auth, i18n, and a
  chat surface. The mobile app is an Expo client. Routes delegate to feature
  screens; remote state, forms, and workflows follow the repository's frontend
  contract.
- The committed 50-question benchmark is the re-runnable test set, exceeding the
  30-question minimum. `docs/benchmark.md` carries the expected answers and
  reference passages.
- **Delivered sources panel, on both surfaces:** every answer lists the
  retrieved passages with the exact text (expandable), authority level and
  label, regulator publication date, collection date, cited/uncited state, and
  the measured conflict banner with the rule that resolved it. A grounding
  banner marks an answer that cites a passage the search never returned or
  states a number no retrieved passage contains. The projection lives once in
  `packages/contracts/src/agent-evidence.ts`, so web and mobile apply the same
  rule.
- **Delivered generative answer surface, on both surfaces:** the imposed
  (a)–(d) answer is parsed into a closed catalog of semantic blocks (sections,
  grounding alert, interaction alert or absence with the four ANSM levels,
  register identity, source conflicts, source list, source-gap notice, limits
  notice) and rendered with json-render 0.24.0. The model never authors layout:
  the spec is built deterministically from the validated answer and evidence,
  then checked by a semantic validator and by the catalog validator; a spec that
  fails either gate falls back to the validated prose. There is no generic HTML
  or Markdown block in the catalog.
- **Not delivered:** the document-version comparison view (source history over
  time). The corpus records `publicationDate`, `collectedAt` and `extractedAt`,
  but there is no side-by-side version UI.

### C — Data and sources

**Status: delivered for the committed corpus; coverage is partial.**

- The register projection is deterministic and rebuildable; its contract is
  `docs/KG.md`.
- Source authority ranking is implemented and enforced in citation rendering.
  The per-source table and funnel are in `docs/sources.md`.
- Forums, blogs, prices, stock, and advertisements are excluded. The pertinence
  filter is part of the collection and cleaning stages.

### D — Technical framework

**Status: delivered.**

- The chain is collect → clean → chunk/contextualise → index → hybrid retrieve
  → rerank → compose → cite → verify.
- The model runs through the Eve harness: OpenRouter `openrouter/free` by
  default, or Groq `openai/gpt-oss-120b` when `AGENT_MODEL_PROVIDER=groq`.
  Retrieval is
  local: PostgreSQL with pgvector and a BM25 postings index; the graph arm reads
  the published Neo4j projection.
- The key is server-only. Cached and offline runs are the default for
  evaluation; the retrieval gate and the arms that read the V1 base trace are
  replayable from committed data. The graph arm needs its graph trace recorded
  locally (it is gitignored).
- Agents are used as a bounded tool-calling loop, not a multi-agent
  free-for-all. The measured retrieval comparison is in `docs/benchmark.md`;
  the agent trajectory suite is in `apps/harness/evals/`.

### E — Answer format and evaluation

**Status: answer contract and retrieval evaluation delivered; generation
evaluation is pending the model run.**

- Every answer carries the four imposed parts. The trajectory evals assert the
  shape, citation presence, numeric check, confidence stamp, abstention, and
  injection-as-data behaviour.
- Trap coverage: close names are measured in the name fixture
  (`XAREG`, `DICLOFAZ`, `CAMOXYL`, `PARACETXL`, `NEXOPAN`); abstention is
  exercised by the eval suite (`corpus-empty-abstention`). The committed
  reasoning-scenario suite has no out-of-scope case.
- **Not delivered:** judge-based generation metrics on the full 50-question set.
  That run needs the model endpoint.

## Measured results in one table

| Area                                                | Result                                                                                                 | Evidence                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| Retrieval, 50 questions, `rag-rerank` benchmark arm | 41/50 answer-correct, 82% (benchmark harness, not the Eve agent)                                       | `docs/benchmark.md`                  |
| Reasoning scenarios                                 | 12/12 scenarios, 13/13 labels (pinned artifact)                                                        | `docs/reasoning-evaluation.md` §2    |
| Multi-hop chains                                    | 7/7 exact sets, micro P/R/F1 = 1, 0 truncated                                                          | `docs/reasoning-evaluation.md` §12   |
| Name resolution, 51 queries                         | verdict 100%, top-1 100%, exact set 100%, silent 0, false 0                                            | `docs/name-resolution-evaluation.md` |
| Name equivalence, 12 groups                         | exact 12/12, P/R/F1 = 1                                                                                | same                                 |
| Agent evals                                         | 2 of 10 no-stub evals passed; 8 stubbed evals blocked by the Groq 403 and Eve's local stub restriction | `docs/AGENT-EVALS.md`                |
| Extraction recall, 20 notices                       | not measured                                                                                           | —                                    |
| Source disagreements                                | not annotated                                                                                          | —                                    |

## What is deliberately not claimed

- The reasoning 12/12 result is against the pinned `d13453fd...` artifact
  (SHA-256 `42a2dd6b...`), which `retrieval:fetch:graph` materializes and
  validates. The scenario labels are owner-approved under the recorded
  override; independent behavioral review is still pending.
- The chain dataset and the name fixture are source-derived and independently
  verified, but both remain `pending_human_spot_check`; the name fixture is not
  pharmacist-reviewed.
- Latencies are single-run library measurements on one host, not load tests.
- The 50-question benchmark is a retrieval and answer-level review; it is not a
  clinical validation.
- The mobile and web surfaces have known uncommitted work in the tree that this
  H2 change does not own.

## Repository map

| Package                  | Role                                                           |
| ------------------------ | -------------------------------------------------------------- |
| `apps/web`               | Next.js presentation and transport                             |
| `apps/mobile`            | Expo client                                                    |
| `apps/harness`           | Eve durable agent, tools, evals                                |
| `packages/api`           | oRPC contracts, procedures, adapters, workers                  |
| `packages/modules`       | Domain: retrieval, chunking, reasoning, name resolution, graph |
| `packages/services`      | Application policies and ports                                 |
| `packages/database`      | Drizzle schema, pgvector and BM25 tables                       |
| `packages/storage`       | Blob storage                                                   |
| `tooling/collection-lab` | Offline source collection                                      |
| `tooling/cleaning-lab`   | Offline corpus cleaning                                        |
| `tooling/rules`          | Reasoning, chain, and name fixtures and verifiers              |
| `packages/benchmark`     | 50-question benchmark data and traces                          |

## Environment

- Bun 1.4.5, Node 26, TypeScript 7.
- PostgreSQL 18.7 with pgvector 0.8.7; Neo4j 5.26.34 Community.
- `GROQ_API_KEY` and `OPENROUTER_API_KEY` are server-only. Never commit `.env`
  or `.env.local`.
- Generation runs through the harness (OpenRouter by default, Groq selectable);
  retrieval embeddings and reranking run locally.
