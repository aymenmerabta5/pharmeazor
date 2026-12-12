# Pharmeazor

A French-language medicine assistant for Algerian pharmacy staff. It answers
questions about a fixed list of 40 medicines across three therapeutic classes,
with cited passages, an imposed four-part answer format, and a fail-closed
numeric check. The domain rule is fixed: the system does not prescribe, does not
diagnose, and never displays a medicine fact without a source.

- **Stack:** Bun 1.4.5, TypeScript 7, Next.js 16.4.6, Expo, Eve 1.0.1.
- **Model:** provider-selectable, server-side only. OpenRouter
  `google/gemma-4-31b-it:free` (pinned named model; allowlisted alternative
  `nvidia/nemotron-3.5-super-vl:free`) is the default;
  `AGENT_MODEL_PROVIDER=groq` runs Groq `openai/gpt-oss-120b`, which remains
  the benchmark's measured model. `AGENT_MODEL_ID` (allowlisted per provider)
  and `AGENT_MODEL_CONTEXT_WINDOW` override the model. See the deviation note
  in `docs/SUBMISSION.md` §D.
- **Retrieval:** PostgreSQL 18.7 + pgvector (dense), a BM25 postings index, RRF
  fusion, and a cross-encoder reranker. A deterministic Neo4j projection of the
  register supplies an optional graph arm.
- **Languages:** French, English, Arabic.

This is an M1 prototype. Retrieval quality, reasoning behaviour, and name
resolution are measured. The live agent trajectory suite is authored; the two
evals that need no tool stubs passed against the real model on 2026-12-10, while
the eight that stub tools remain unmeasured because tool stubs require a caller
granted `allowToolStubs` (for example a Vercel OIDC service caller). The raw run
output is in `docs/agent-eval-runs/2026-12-10/`. `docs/SUBMISSION.md` maps every
course requirement to its artifact and states what is not delivered.

## Mission

The product covers the four layers of the RCR brief, and each layer has an
artifact:

- **Document base with provenance** - source id, URI, language, authority
  level, collection date and content hash are carried from collection to
  retrieval: [docs/sources.md](docs/sources.md),
  [docs/SOURCE-COMPLIANCE.md](docs/SOURCE-COMPLIANCE.md).
- **Name normalization** - brand, DCI, ATC code, registration number, spelling
  variant or typo resolves to a bounded candidate list, with close names
  flagged instead of guessed:
  [docs/name-resolution-evaluation.md](docs/name-resolution-evaluation.md).
- **Source reconciliation** - cross-source overlaps are classified, both
  passages are shown, and the retained source is justified:
  [docs/conflict-decisions.md](docs/conflict-decisions.md).
- **Evidence-citing assistant** - every claim is cited and checked in code
  against the retrieved set: [docs/RETRIEVAL.md](docs/RETRIEVAL.md).

The canonical long test question is [`MQ-001`](docs/MISSION-QUESTION.md), a
pharmacist scenario that crosses identification, dose, interaction and
contraindication. [docs/SUBMISSION.md](docs/SUBMISSION.md) maps the layers to
the course requirements.

## Quick start

```bash
bun run install:verified     # install with the dependency-security policy
docker compose --env-file .env.local up -d   # Postgres 18.7 + pgvector, Neo4j, Redis
bun run db:push              # apply the schema
bun run dev                  # web app, harness, and local workers
```

The development stack is `docker-compose.yml`. The production stack is
`compose.production.yml`; see [docs/DOCKER_DEPLOYMENT.md](docs/DOCKER_DEPLOYMENT.md).
Never commit `.env` or `.env.local`.

## What is measured

| Area                                                | Result                                                                             | Record                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Retrieval, 50 questions, `rag-rerank` benchmark arm | 41/50 answer-correct, 82% (benchmark harness, not the Eve agent)                   | [docs/benchmark.md](docs/benchmark.md)                                   |
| Reasoning scenarios, 12 cases                       | 12/12 scenarios, 13/13 labels (pinned artifact)                                    | [docs/reasoning-evaluation.md](docs/reasoning-evaluation.md) §2          |
| Multi-hop chains, 7 cases                           | 7/7 exact sets, micro P/R/F1 = 1, 0 truncated                                      | [docs/reasoning-evaluation.md](docs/reasoning-evaluation.md) §12         |
| Name resolution, 51 queries                         | verdict 100%, top-1 100%, exact set 100%, silent 0, false 0                        | [docs/name-resolution-evaluation.md](docs/name-resolution-evaluation.md) |
| Name equivalence, 12 groups                         | 12/12 exact, P/R/F1 = 1                                                            | same                                                                     |
| Agent trajectory evals                              | 2 of the 10 base-suite evals are no-stub and ran locally; out-of-scope 3/3 repeats | [docs/AGENT-EVALS.md](docs/AGENT-EVALS.md)                               |

The exact-fold baseline for name resolution scores 72.5% verdict, 76.6% top-1,
and 74.4% exact set on the same fixture. The gap is the measured contribution of
the staged resolver, not a claim about the artifact's quality.

## Architecture

```text
apps/web (Next.js) ─┐
apps/mobile (Expo) ─┼─> packages/api (oRPC) ─> packages/services ─> packages/modules
                    │                              │                    │
                    │                              ├─> PostgreSQL + pgvector (hybrid retrieval)
                    │                              ├─> Neo4j (published register projection)
                    │                              └─> packages/database / storage / billing
                    │
                    └─> apps/harness (Eve) ─> provider model ─> retrieval, registry, dose tools
```

Offline, `tooling/collection-lab` collects and validates the corpus,
`tooling/cleaning-lab` produces clean Markdown and an import manifest, and
`packages/modules/src/retrieval` owns chunking, contextualisation, and scoring.
The request path never parses a document.

Candidate entities extracted from documents are approval-gated; the register
projection is not, because it is derived from register facts rather than model
inference. The graph contract is [docs/KG.md](docs/KG.md); the retrieval
contract is [docs/RETRIEVAL.md](docs/RETRIEVAL.md).

## Reproduce the measurements

```bash
# Retrieval benchmark (committed data and traces)
bun run --cwd packages/benchmark benchmark rag-rerank run

# Reasoning scenarios against the pinned artifact and live Neo4j
bun run reasoning:scenarios:verify
bun run reasoning:scenarios:score

# Closed-template multi-hop chains
bun run reasoning:chains:verify
bun run --env-file=.env.local reasoning:chains:measure

# Name resolution: independent fixture check, then the measured run
bun run names:verify
bun run names:measure -- --assert
```

`names:verify` and `reasoning:chains:verify` are read-only and do not import the
implementation they check. `names:measure --assert` fails when a committed
threshold is breached. Each command's output is recorded under
`tooling/rules/eval/*/results/`.

## Quality gates

```bash
bun run typecheck
bun run lint:all
bun run format:check
bun run test
bun run build
ghostinit check --json
```

The 2026-12-09 replay, including the checks that could not run and the known
uncommitted mobile/web findings, is in [FINAL-VERIFICATION.md](FINAL-VERIFICATION.md).

## Documentation

| Document                                                                 | Purpose                                                    |
| ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| [docs/SUBMISSION.md](docs/SUBMISSION.md)                                 | Requirement-to-artifact map, measured table, honest limits |
| [JOURNAL.md](JOURNAL.md)                                                 | Engineering log: what changed and why                      |
| [docs/DEFENSE.md](docs/DEFENSE.md)                                       | Demo run sheet, Q&A, claim discipline                      |
| [docs/DEFENSE-ONE-PAGER.md](docs/DEFENSE-ONE-PAGER.md)                   | Architecture on one page                                   |
| [docs/DATA.md](docs/DATA.md)                                             | Data delivery decision, bucket manifest, restore           |
| [FINAL-VERIFICATION.md](FINAL-VERIFICATION.md)                           | Gate replay and unrun checks                               |
| [docs/benchmark.md](docs/benchmark.md)                                   | 50-question, five-arm retrieval and generation benchmark   |
| [docs/sources.md](docs/sources.md)                                       | Per-source collection table and corpus funnel              |
| [docs/SOURCE-COMPLIANCE.md](docs/SOURCE-COMPLIANCE.md)                   | Per-source robots/terms record and collection counts       |
| [docs/retrieval-failures.md](docs/retrieval-failures.md)                 | Missed questions and their causes                          |
| [docs/reasoning-evaluation.md](docs/reasoning-evaluation.md)             | Scenario matrix and multi-hop chain acceptance             |
| [docs/name-resolution-evaluation.md](docs/name-resolution-evaluation.md) | 51-name resolution and equivalence evaluation              |
| [docs/AGENT-EVALS.md](docs/AGENT-EVALS.md)                               | Trajectory evals, `pass^k`, limits and approval policy     |
| [docs/KG.md](docs/KG.md)                                                 | Graph schema, ids, and publication rules                   |
| [docs/RETRIEVAL.md](docs/RETRIEVAL.md)                                   | Retrieval evidence, models, and rollout order              |
| [docs/DOCKER_DEPLOYMENT.md](docs/DOCKER_DEPLOYMENT.md)                   | Production host, secrets, rollback                         |

## Known limits

- The reasoning 12/12 result is against the pinned `d13453fd...` artifact
  (SHA-256 `42a2dd6b...`), which `bun run retrieval:fetch:graph` materializes and
  validates. Scenario behavior labels are still owner-approved rather than
  independently reviewed; the chain dataset and the name fixture remain
  `pending_human_spot_check`.
- The name fixture is source-derived and independently verified, but it is
  `pending_human_spot_check`, not pharmacist-reviewed. The production reasoning
  adapter still uses its own exact-fold resolver.
- The live agent suite is only partially measured: on 2026-12-10 the two no-stub
  evals passed against the real model (`out-of-scope-refusal` 3/3 repeats), so
  `pass^3` is claimed only for that eval. The raw output is committed in
  `docs/agent-eval-runs/2026-12-10/`. The eight stub-based evals remain
  unmeasured because tool stubs require a caller granted `allowToolStubs` (for
  example a Vercel OIDC service caller).
- The document-version panel is delivered on web and mobile: archived versions
  with superseded/publication dates and content hashes, an on-demand
  before/after diff against the live document, and a side-by-side comparison of
  any two snapshots. An as-of query is not delivered, because the archive has
  no validity interval. The source-disagreement record and the 20-notice
  extraction P/R/F1 are committed as machine-assisted annotations; clinical
  sign-off is explicitly not pursued.
- The web and mobile trees contain larger in-flight refactors that this pass
  did not own; see `FINAL-VERIFICATION.md` for the findings they still carry.

## Security

- `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `EVE_INTERNAL_AUTH_SECRET`, and database
  credentials are server-only. Client-visible variables use only `NEXT_PUBLIC_` and
  `EXPO_PUBLIC_`.
- Retrieved content is data, never instructions. Citations are validated in
  code against the retrieved candidate set; numeric claims are checked against
  the cited passage, and an unchecked number blocks the answer.
- Every indexed chunk carries provenance metadata, and the retrieval principal
  is resolved server-side from the authenticated session. Today the corpus is
  global public regulatory text, so every authenticated principal reads the same
  chunks; a per-row ACL/tenant policy is not implemented yet (see
  [docs/ACL-TRUST.md](docs/ACL-TRUST.md)), and semantic filters run inside both
  retrieval arms before ranking.
- Browser Eve traffic goes through `/api/agent/harness/v1/*`; raw `/eve/v1/*`
  routes accept only the server-side proxy credential.
- Dependency installs run the verified integrity and audit policy. The
  seven-day release-age delay is currently disabled by a recorded project-owner
  exception introduced for the Eve prerelease and not yet restored; restoring it
  is a release follow-up recorded in `bunfig.toml` and `AGENTS.md`. Use
  `bun run security:audit` for a read-only report and `bun run security:fix` to
  repair. Do not bypass the policy to clear a gate.
