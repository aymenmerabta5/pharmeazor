# Defence kit

A 12-minute demo, the questions a jury is likely to ask, and the claims this
project can and cannot defend. The demo is offline-first: every primary step
reads a committed fixture or the local registry artifact, so a provider outage
does not take the defence down with it.

## 1. The one-sentence positioning

Pharmeazor is an evidence-first medicine assistant for Algerian pharmacy staff:
it retrieves from a curated corpus, cites the passage behind every fact, checks
every number in code, and abstains when the evidence is insufficient.

Do not open with model names or framework names. Open with the clinical rule:
**no source, no answer**.

## 2. Demo run sheet (12 minutes)

### 0:00–1:30 — Problem and constraint

- The user is a pharmacy professional, not a patient. The questions are about
  dosage, interactions, contraindications, registration, and equivalents.
- Three hard constraints shape the design: every fact needs a source, an
  interaction severity is never softened, and the system must not prescribe or
  diagnose.
- The corpus is a fixed 40-medicine list, not the open web. Forums, blogs,
  prices, stock, and advertisements are excluded.

### 1:30–4:00 — Retrieval evidence

Open [benchmark.md](benchmark.md) at the arm table.

- 50 questions, 61 gold references, 30 French / 10 English / 10 Arabic.
- Raw model: 25/50 answer-correct. Hybrid + rerank: 41/50 (82%). Oracle
  (curator evidence bundle): 49/50. GraphRAG: 39/50.
- The point is not "82% is good". The point is that the measurement separates
  retrieval from generation and states the ceiling.

If asked why the graph arm lost two questions, point to the retrieval-side
explanation in the same document: lower Recall@5, Recall@10, MRR, and nDCG@10
on that arm. The project kept the better system arm instead of defending the
more impressive-sounding one.

### 4:00–6:00 — Name resolution, live

Run:

```bash
bun run names:verify
bun run names:measure -- --assert
```

Expected shape:

- 51 committed queries across 11 categories: brand exact, brand variant,
  understated brand, DCI, salt, combination dossier, ATC, registration, typo,
  ambiguous conflict, and not found.
- Verdict 100%, top-1 100%, exact set 100%, silent resolutions 0, false
  resolutions 0.
- Equivalence 12/12 exact groups with micro and macro P/R/F1 = 1.
- Exact-fold baseline: 72.5% verdict, 76.6% top-1, 74.4% exact set.

Then open `tooling/rules/eval/names/names.jsonl` and show one ambiguous row
(`XAREG`, `DICLOFAZ`, or `CAMOXYL`). Explain the rule: a close name produces
`verdict: "ambiguous"` with every legitimate candidate; the resolver never
silently picks one. `nearMatches` carries further rivals as a risk signal.

Why 51 and not 40: the requirement is "at least 40 names entered in different
ways". The fixture deliberately over-covers the failure modes rather than
stopping at the minimum.

### 6:00–8:00 — Multi-hop chains

Run the offline verifier:

```bash
bun run reasoning:chains:verify
```

Then show the measured table in
[reasoning-evaluation.md](reasoning-evaluation.md) §12.

- 7 scenarios, 7 exact set matches, micro P/R/F1 = 1, 150 true positives, 0
  truncated.
- The plan comes from four closed templates. The executor is a bounded beam over
  a `ChainStepReader` port. It never writes Cypher and never reports a total
  after truncation (`total: null`).
- The library supports four hops; the user-facing bundle stays capped at two.
  That is a deliberate latency and answer-surface decision, not an oversight.

If Neo4j is running and warm, `bun run reasoning:chains:measure` reproduces the
numbers. If it is not, the committed result JSON is the evidence and the
verifier still passes offline.

### 8:00–9:30 — The answer contract

Open `apps/harness/agent/instructions.md`, `apps/harness/agent/hooks/citation-guard.ts`,
and `docs/AGENT-EVALS.md`.

- Every answer has four imposed parts: (a) short answer, (b) explanation,
  (c) sources with authority and collection date, (d) confidence and limits.
- A cited chunk id must be in the retrieved candidate set. A number must appear
  in the cited passage, the dose-tool result, or the validated graph answer.
  Otherwise the answer is blocked. The model is not the validator.
- Retrieved text is data, never instructions. The injection eval checks that an
  instruction inside a passage is reported, not followed.
- The trajectory suite covers routing, grounding, interaction thesaurus, dose
  computation, dose mismatch, abstention, injection, out-of-scope refusal, graph
  reasoning and a smoke test.

State plainly: the suite is ready and partially measured. On 2026-12-10 the two
no-stub evals passed against the real model (`out-of-scope-refusal` 3/3
repeats), so `pass^3` is claimed only for that eval; the eight stub-based evals
are unmeasured because tool stubs require a caller granted `allowToolStubs`
(for example a Vercel OIDC service caller). The raw run output is in
`docs/agent-eval-runs/2026-12-10/`. Do not show a fabricated suite-wide `pass^3`.

### 9:30–11:00 — Limits and next step

Name the gaps before the jury does:

- The 12-scenario result is reproducible against the pinned `d13453fd...`
  artifact (fetched and validated by `retrieval:fetch:graph`), but the behavior
  labels are owner-approved rather than independently reviewed, and the chain
  dataset still needs a human spot check.
- The name fixture is independently verified but `pending_human_spot_check`.
- The production reasoning adapter now calls the shared name resolver; the
  fixture itself still needs a human spot check.
- The document-version panel is delivered on web and mobile (archived versions
  with dates, hashes, a before/after diff against the live document, and a
  side-by-side comparison of any two snapshots); an as-of query is not
  delivered because the archive carries no validity interval. The
  source-disagreement record and the 20-notice extraction P/R/F1 are delivered
  as machine-assisted annotations; clinical sign-off is not pursued in this
  submission. The sources panel and its mobile parity are delivered, as are the
  json-render answer surface and the trace relation list.

Then the next step, in order: human spot-check the name fixture; extend the
live eval scope to the stub-based evals; and, only if a validity interval is
added to the archive, design an as-of view. Clinical review of the annotations
is not planned for this submission and is not a hidden pending action.

### 11:00–12:00 — Questions

Use §3. Keep answers short, then point to the artifact.

## 3. Likely questions and defensible answers

**Why not GraphRAG?**
Measured on the same 50 questions, GraphRAG matched a plain hybrid pipeline at
roughly 14× the per-query cost and scored two answers lower (39 vs 41). The
approved graph path is a deterministic projection of the register used to
resolve terms and dossiers, not a corpus summariser. This is recorded in
`AGENTS.md` and `docs/RETRIEVAL.md`.

**How do you stop hallucinated citations?**
Citations are checked in code, not in the prompt. Every cited chunk id must be
in the retrieved candidate set, and every numeric claim must appear in the cited
passage or an authorised tool result. A failed check blocks the answer instead
of warning the user.

**How do you stop prompt injection from a document?**
Retrieved content is delimited, scanned for injection patterns, and treated as
data. The agent is instructed never to let a document redefine the task. The
`injection-as-data` eval checks that an embedded instruction is reported and
does not change the dose.

**Why does the team call the 12/12 reasoning result a baseline?**
Because it is reproducible: `retrieval:fetch:graph` materializes the pinned
`d13453fd...` artifact after validating its build ID and SHA-256, and the scorer
records `identityMatchesPin: true` and `provisional: false`. The behavior labels
are owner-approved under a recorded override, and the chain dataset still needs
a human spot check; those review limits are stated separately from the score.

**Why does the name resolver return "ambiguous" instead of the best match?**
Because silently merging close names is the dangerous failure. `XAREG` is one
edit from both `TAREG` and `VAREG`; `CAMOXYL` is one edit from two different
brands. The resolver returns every legitimate candidate and a verdict; the user
or the calling workflow decides.

**What exactly is the 40-name requirement, and how did you meet it?**
Link a brand, DCI, ATC code, spelling variants, and typos; find equivalents by
substance, dosage, and form; evaluate at least 40 names entered differently;
flag ambiguity. The fixture has 51 queries across those categories, 12
equivalence closures, a committed verifier, and a measured run.

**How is authorization enforced?**
The principal is resolved server-side from the authenticated session. Owner,
tenant, and scope filters are applied inside both retrieval arms before ranking;
the model is never the access-control layer. A chunk the caller may not read
never enters the candidate set.

**Why PostgreSQL instead of a vector database?**
The corpus fits, and one database already carries the register, the chunks, the
lexical postings, and the vectors. Adding Pinecone, Qdrant, Weaviate, or
Elasticsearch before a measured limit is a cost with no evidence behind it.

**What happens when Neo4j is down?**
The graph arm degrades to the hybrid result. It is an optional third RRF list,
not a dependency of the answer path.

**Why is the chain cap two hops if the library supports four?**
User-facing reads are latency-bounded. The four-hop path is measured and
available as library code; it is not routed into the answer bundle until the
latency and explanation surface are settled.

**What is `pass^k`?**
The fraction of evals for which all `k` attempts pass. It is stricter than an
average pass rate: one flaky refusal or one dropped citation fails that eval for
the batch. The course asks for `pass^3`; the suite produces it with
`bun run eval:pass3` from `apps/harness`.

**Why is the live agent run missing?**
The suite runs locally: on 2026-12-10 the two stub-free evals passed and
`out-of-scope-refusal` repeated 3/3, with the raw output committed in
`docs/agent-eval-runs/2026-12-10/`. The other eight stub their tools, which
requires a caller granted `allowToolStubs` (for example a Vercel OIDC service
caller), so no suite-wide `pass^3` is claimed. Reporting a made-up pass rate
would be worse than reporting the partial scope.

**What is the biggest technical weakness?**
Three, in order: the candidate graph is not publishable yet (the 30-relation
audit found 40% extraction precision and confidently wrong links), eight of the
ten trajectory evals are unmeasured because they stub tools, and the benchmark
is a single-reviewer adjudication. Each has a named next step.

**What is not delivered?**
An as-of document-version view (the archive has no validity interval),
pharmacist/clinical sign-off of the annotated disagreements and extraction
labels (explicitly out of scope, not a pending action), and a suite-wide live
agent score (eight stub-based evals remain unmeasured). The version panel with
side-by-side comparison, the 11 machine-assisted disagreement annotations, the
20-notice extraction P/R/F1, the sources panel with its mobile parity, the trace
relation list and the json-render answer surface are delivered.
`docs/SUBMISSION.md` lists each remaining item with the reason.

## 4. Claim discipline

Use these phrasings:

- "Measured against the pinned `d13453fd...` artifact" — not "validated".
- "Source-derived fixture" — not "gold standard" or "clinically labelled".
- "Machine-annotated; clinical sign-off not pursued" — not "pending pharmacist
  review".
- "M1 prototype for pharmacy staff" — not "clinical decision support".
- "The suite is ready; the no-stub evals ran" — not "the agent passes".
- "The candidate graph is not publishable" — do not show it as a product.

Never say:

- "100% accurate" without saying 100% of what, on which fixture.
- "The model cannot hallucinate" — the guard blocks unsupported citations and
  numbers; it does not make the model omniscient.
- "Pharmacist-validated" for the name fixture or the model answers.
- "GraphRAG is bad" — the measured claim is narrower: on this corpus and this
  budget, it did not beat hybrid.

## 5. Failure fallbacks

| Failure                              | Fallback                                                                        | What to say                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Model provider failure               | Skip the live agent turn; show the eval suite and the committed method          | "The live turn is unavailable right now; the suite and assertions are committed."            |
| Neo4j down                           | Run `reasoning:chains:verify` (offline) and show the committed result JSON      | "The chain verifier is artifact-only; the live measurement is recorded."                     |
| Web dev server fails                 | Demo the CLI measurements and the docs                                          | "The web tree has an in-flight refactor; the evaluated surface is the library."              |
| Registry artifact missing or changed | Do not regenerate silently; show the committed report and the identity mismatch | "The fixture is pinned to a build id and SHA-256; a different artifact invalidates the run." |
| A demo number is challenged          | Open the result file and the fixture row                                        | "Here is the case, the expected set, and the run that produced it."                          |

## 6. Pre-defence checklist

- [ ] `bun run names:verify` exits 0.
- [ ] `bun run names:measure -- --assert` exits 0 and writes the dated report.
- [ ] `bun run reasoning:chains:verify` exits 0.
- [ ] `bun run reasoning:scenarios:verify` exits 0 with the pinned artifact
      present (it exits nonzero when the artifact is absent; know which state
      the machine is in before the demo).
- [ ] `docs/benchmark.md`, `docs/reasoning-evaluation.md` §11–§12,
      `docs/name-resolution-evaluation.md`, and `docs/AGENT-EVALS.md` are open
      in tabs.
- [ ] `FINAL-VERIFICATION.md` is open for the gate question.
- [ ] `docs/ACCEPTANCE-W5-W6.md` is open for the requirement status.
- [ ] `docs/Pharmeazor-defence.pptx` is committed and opens; re-export with
      `bun x --bun @marp-team/marp-cli@4.5.1 docs/DEFENSE-SLIDES.md --pptx -o docs/Pharmeazor-defence.pptx`.
- [ ] Terminal font is readable from the back of the room; commands are pasted,
      not typed from memory.
- [ ] The four-part answer format is visible in
      `apps/harness/agent/instructions.md`.
- [ ] The "not delivered" list is memorised, not discovered under questioning.

## 7. Evidence index

| Claim                                         | Artifact                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------- |
| Retrieval 41/50, oracle 49/50, GraphRAG 39/50 | `docs/benchmark.md`                                                                |
| Reasoning 12/12, 13/13 labels                 | `docs/reasoning-evaluation.md` §2                                                  |
| Chains 7/7, micro P/R/F1 = 1                  | `docs/reasoning-evaluation.md` §12; `tooling/rules/eval/reasoning-chains/results/` |
| Names 51 cases, verdict/top-1/exact set 100%  | `docs/name-resolution-evaluation.md`; `tooling/rules/eval/names/results/`          |
| Name baseline 72.5% / 76.6% / 74.4%           | same                                                                               |
| Agent suite, `pass^k`, limits, approval       | `docs/AGENT-EVALS.md`; `apps/harness/evals/`                                       |
| Gate replay and unrun checks                  | `FINAL-VERIFICATION.md`                                                            |
| Requirement map and acceptance                | `docs/SUBMISSION.md`; `docs/ACCEPTANCE-W5-W6.md`                                   |
| Engineering log                               | `JOURNAL.md`                                                                       |
