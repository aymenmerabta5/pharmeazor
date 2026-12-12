---
marp: true
title: Pharmeazor final defence
description: Evidence-first medicine answers for Algerian pharmacy staff
paginate: true
---

# Pharmeazor: evidence-first medicine answers for pharmacy staff

- M1 prototype for pharmacy staff: 40 core medicines across three therapeutic classes.
- The rule that shapes the product: **no source, no answer**.
- Every claim in this deck maps to a file listed in `docs/SUBMISSION.md`.
- Final defence, 18 December 2026.

<!--
Say: open with the clinical rule, not with model or framework names. Pharmeazor is an evidence-first medicine assistant for Algerian pharmacy staff: it retrieves from a curated corpus, cites the passage behind every fact, checks every number in code, and abstains when the evidence is insufficient.

If asked what this is not: it is an M1 prototype, not clinical decision support, and it does not prescribe or diagnose.

If asked for evidence, open: docs/DEFENSE.md §1 (one-sentence positioning) and docs/SUBMISSION.md (the requirement map).
-->

---

## The problem: dispersed information, confident wrong answers

- A pharmacy question needs several things at once: dose, interaction, contraindication, registration status, and equivalent product.
- The evidence is dispersed across registers, SmPCs, notices and institutional references, in several languages and formats.
- A fluent model answer is a clinical risk when it is wrong: a hallucinated dose or interaction is not a formatting bug.
- So the system is retrieval-first over a fixed corpus, not a chatbot over the open web.
- The corpus excludes forums, blogs, prices, stock and advertisements.
- Design rule: no source, no answer.

<!--
Say: the user is a pharmacy professional, not a patient. Three hard constraints shape the design: every fact needs a source, an interaction severity is never softened, and the system must not prescribe or diagnose.

If asked why a fixed corpus: the 40-medicine list is the filter, so a gateway answer cannot come from an advertisement or a forum post.

If asked for evidence, open: docs/SUBMISSION.md (introduction) and docs/sources.md (scope and source table).
-->

---

## Scope: three classes, 40 medicines, five contributing sources

- 40 core medicines in three classes: antalgiques et anti-inflammatoires (12), antibiotiques (14), antihypertenseurs (14), listed in `docs/data/medicines.csv`.
- Five sources contributed clean documents: SANTE_MSP and ANPP RCP (authority 1), BDPM_FR and DailyMed (3), Pharm'Net catalogue (4).
- Eight sources are registered; ANPP_SITE, EMA and the old PHARMNET have no v1 contribution.
- 454 verified document rows, stored as 340 physical files by content hash.
- Registers are far larger than the scope: 5,590 of 35,000 rows match the 40 medicines.
- Registers feed the graph; only documents feed the retrieval corpus.

<!--
Say: the list is a medicine filter, not an ATC class or a product-type column. Authority levels run 1 official Algerian, 2 reserved, 3 foreign institutional, 4 Algerian professional/secondary.

If asked why only five sources: eight are registered, five contributed clean documents in v1; the other three were not collected or were superseded.

If asked for evidence, open: docs/data/medicines.csv, docs/sources.md (collection table), and tooling/collection-lab/README.md §7.
-->

---

## Three global rules

- **Never prescribe, never diagnose.** The system supplies evidence to a professional, not a clinical decision.
- **Never state information without a source.** Every fact is tied to a retrieved passage; every number is checked in code.
- **Never use real patient data.** The corpus is public documents; patient data stays out of the index entirely.
- The rules are enforced in code and contracts, not only in the prompt.
- Interaction severity is never softened, and "no interaction listed" is never rendered as "no risk".

<!--
Say: these three rules are the product, not a disclaimer. The citation guard, the numeric check and the absence notice are where they become code.

If asked how the third rule is enforced: the corpus is public regulatory and institutional documents; no patient records are collected or indexed.

If asked for evidence, open: docs/SUBMISSION.md (introduction and B4), apps/harness/agent/instructions.md, and packages/contracts/src/agent-evidence.ts.
-->

---

## Architecture: collection to the two apps

- **Collection** (offline): five sources into validated documents with provenance.
- **Cleaning, sections, normalization**: clean Markdown plus an import manifest; heading-based sections (3,360 sections from 336 documents); name and register normalization.
- **Retrieval**: chunk, contextualize, embed with BGE-M3, index in pgvector HNSW and BM25, fuse with RRF, rerank, re-scan for injection.
- **Reasoning**: a deterministic engine over the published Neo4j register projection; the model explains a verdict but cannot change it.
- **Agent**: Eve instructions plus ten typed tools, behind the citation, numeric and format guard.
- **Web and mobile**: one evidence projection and a closed json-render answer catalog; only the renderers differ.

<!--
Say: follow the pipeline left to right: collection, cleaning, sections, normalization, retrieval, reasoning, agent, then the two surfaces. The model is one component in the loop, not the system.

If asked what runs where: embeddings and reranking are local; the model runs through Eve and is provider-selectable (OpenRouter google/gemma-4-31b-it:free by default for the demo, Groq openai/gpt-oss-120b selectable and still the benchmark's measured model); PostgreSQL holds chunks, vectors and lexical postings; Neo4j holds the derived graph projection.

If asked for evidence, open: docs/DEFENSE-ONE-PAGER.md (the diagram and layers) and AGENTS.md §Retrieval Architecture.
-->

---

## Provenance: every answer traces back to a document

- Documents carry source id, URI, language, authority level, collection date and content hash through every stage.
- Authority is ordered 1 official Algerian, 2 reserved, 3 foreign institutional, 4 Algerian professional; an unknown level is never treated as official.
- Chunks carry a stable identity (document, section path, ordinal), a content hash, the embedding model revision and an injection verdict.
- Re-embedding is driven by the content hash, and deleted documents lose their chunks, so stale evidence does not survive quietly.
- The original file stays behind the chunk (`retrieval_source_files`), so a reader can open the document an answer came from.
- A citation is accepted only if its chunk id is in the retrieved candidate set; otherwise the answer is blocked.

<!--
Say: provenance is a chain, not a label: source, document, section, chunk, candidate, citation. The same fields travel from collection to the answer.

If asked about authorization: the principal is resolved server-side; owner, tenant and scope filters are applied inside every retrieval arm before ranking. The model is never the access-control layer.

If asked for evidence, open: docs/SUBMISSION.md B1, docs/DEFENSE-ONE-PAGER.md ("Layers"), and packages/database/src/schema/retrieval.ts.
-->

---

## Retrieval measured on 50 questions

- The set: 50 questions, 61 gold references, 30 French / 10 English / 10 Arabic; 47 expect an answer and 3 are in-corpus abstention traps.
- Five arms on the same questions, one reviewer, 250 answers graded C (correct), P (partly correct) or I (incorrect).
- C/P/I counts: raw 25/18/7; rag 36/7/7; rag-rerank 41/7/2; oracle 49/0/1; rag-graph 39/9/2.
- The deployed ordering is 41/50 = 82%; raw is 25/50 = 50%; the oracle (curator evidence bundle) ceiling is 49/50 = 98%.
- The 8-question gap to oracle is the retrieval gap; candidate recall@50 is 80.33% macro, so about one in five references never reaches the reranker.
- Reranking the same 12 passages gains 5 correct answers; the graph arm loses 2 (both C to P) and scores lower Recall@5, Recall@10, MRR and nDCG@10.

<!--
Say: the point is not "82% is good". The point is that the measurement separates retrieval from generation and states the ceiling. This is the benchmark harness over the recorded retrieval trace, not the Eve agent.

If asked why the graph arm lost: the retrieval-side explanation is lower Recall@5, Recall@10, MRR and nDCG@10 for the graph arm on the same questions. The project kept the better system arm instead of the more impressive-sounding one.

If asked for evidence, open: docs/benchmark.md §Generation arms (the five-arm table) and §Retrieval arms.
-->

---

## Normalizing names: 51 queries, measured

- 51 committed queries across 11 categories: brand exact/variant/understated, DCI, salt, combination dossier, ATC, registration, typo, ambiguous conflict, not found.
- Verdict 100%, top-1 100%, exact set 100%; recall@3 96.1% and precision@3 99.3%.
- Silent resolutions 0 and false resolutions 0: a close name returns every legitimate candidate as `ambiguous`, never a silent pick.
- Equivalence (same substance, dosage and form): 12/12 groups exact, micro and macro P/R/F1 = 1; 377 groups over 1,034 products.
- Exact-fold baseline on the same artifact: 72.5% verdict, 76.6% top-1, 74.4% exact set.
- Why 51 and not 40: the requirement is at least 40 names entered differently; the fixture deliberately over-covers the failure modes.

<!--
Say: run bun run names:verify, then bun run names:measure -- --assert. Open one ambiguous row (XAREG, DICLOFAZ or CAMOXYL) and explain that a close name produces "ambiguous" with every legitimate candidate.

If asked why not the best match: silently merging close names is the dangerous failure. XAREG is one edit from both TAREG and VAREG.

If asked for evidence, open: docs/name-resolution-evaluation.md §6, tooling/rules/eval/names/names.jsonl, and tooling/rules/eval/names/results/names-2026-12-09.md.
-->

---

## Graph reasoning: 12/12 scenarios, 7/7 chains

- 12/12 scenarios and 13/13 expected labels against the pinned `d13453fd...` artifact (3,187 nodes, 14,869 edges; `identityMatchesPin: true`, `provisional: false`).
- The labels are owner-approved, not independently behaviour-reviewed; RS-05, RS-06 and RS-12 are clearly marked synthetic fixtures.
- Chains: 7/7 exact set matches, micro P/R/F1 = 1 over 150 true positives, 0 false positives, 0 false negatives, 0 truncated.
- Chain plans come from four closed templates; execution is a bounded beam over a `ChainStepReader` port, never free-written Cypher.
- A truncated read reports `total: null`; it never claims completeness.
- The library supports four hops; the user-facing bundle is capped at two by choice (latency and answer surface).

<!--
Say: the scenario score is against the pinned artifact, and the chain result is an offline measurement. Both are reproducible; neither is a clinical validation.

If asked why the labels are a baseline: the pinned artifact identity is reproducible, but the behaviour labels are owner-approved under a recorded override and a human spot check is still pending.

If asked for evidence, open: docs/reasoning-evaluation.md §2 and §12, tooling/rules/eval/reasoning-scenarios/results/score-2026-12-09.json, and tooling/rules/eval/reasoning-chains/results/chains-2026-12-09.json.
-->

---

## The answer contract

- Every answer has four imposed parts: (a) short answer, (b) explanation, (c) sources with authority and collection date, (d) confidence and limits.
- Citations are validated in code: a cited chunk id must be in the retrieved candidate set, and a number must appear in the cited passage or an authorized tool result.
- A failed check blocks or corrects the answer once; the model is not the validator.
- Retrieved text is data, never instructions: it is delimited, scanned at ingest and again at read time, and the prompt declares it untrusted.
- Ten typed tools: corpus search, verified reasoning, registry lookup, interaction check, dose calculation, document extraction, equivalent-product search, prescription review, patient precautions and counseling sheet.
- The interface renders a closed catalog of semantic blocks; a model string can never become layout.

<!--
Say: the four parts are imposed by the harness and checked at runtime. A cited chunk outside the retrieved set is a hard failure, not a formatting issue.

If asked about injection: the injection eval checks that an instruction embedded in a passage is reported as data and does not change the dose.

If asked about the live agent run: the two stub-free evals passed locally on 2026-12-10 (`out-of-scope-refusal` 3/3 repeats); the eight stub-based evals need a caller granted `allowToolStubs`, so no suite-wide pass^3 is claimed. The raw output is in docs/agent-eval-runs/2026-12-10/. Do not show a fabricated pass^3.

If asked for evidence, open: apps/harness/agent/instructions.md, apps/harness/agent/hooks/citation-guard.ts, and docs/AGENT-EVALS.md.
-->

---

## Demonstration flow (12 minutes)

- 0:00-1:30 Problem and constraint: pharmacy professional, fixed 40-medicine corpus, source rule.
- 1:30-4:00 Retrieval evidence: `docs/benchmark.md` arm table; 41/50 against oracle 49/50 and GraphRAG 39/50.
- 4:00-6:00 Name resolution live: `bun run names:verify`, `bun run names:measure -- --assert`, one ambiguous row.
- 6:00-8:00 Multi-hop chains: `bun run reasoning:chains:verify`, then `docs/reasoning-evaluation.md` §12.
- 8:00-9:30 Answer contract: instructions, citation guard, `docs/AGENT-EVALS.md`; state that 2 of the 10 evals ran live.
- 9:30-11:00 Limits and next step; 11:00-12:00 questions.

<!--
Say: this is the run sheet in docs/DEFENSE.md. The demo is offline-first: every primary step reads a committed fixture or the local registry artifact, so a provider outage does not take the defence down.

If a step fails: model provider unavailable, skip the live agent turn; Neo4j down, run the offline chain verifier and show the committed result; web server down, demo the CLI measurements and the docs.

If asked for evidence, open: docs/DEFENSE.md §2 (demo run sheet) and §5 (failure fallbacks).
-->

---

## Honest limits

- ANPP SmPCs cover 14 of 40 medicines; the Algerian nomenclature covers all 40, so official evidence is uneven.
- OCR is not proven: scanned PDFs are not trusted as text.
- The ANSM interaction Thesaurus is frozen at its September 2023 edition.
- The suite-wide agent `pass^3` is not claimed: 2 of the 10 base-suite evals ran locally (out-of-scope 3/3), and the 8 stub-based ones need a caller granted `allowToolStubs`.
- The 50-question set references 13 of 40 medicines and is a single-reviewer adjudication, not clinical validation.
- The reranker is optional off the measured deployment, and the graph arm's marginal gain is measured but modest.

<!--
Say: name the gaps before the jury does. Each one is a limit of the evidence, not a hidden failure.

If asked whether the agent passes: the suite is ready and only the two no-stub evals have run; reporting a made-up pass rate would be worse than reporting the partial scope.

If asked for evidence, open: docs/DEFENSE-ONE-PAGER.md §Measured limits, docs/AGENT-EVALS.md, docs/SUBMISSION.md §What is deliberately not claimed, and FINAL-VERIFICATION.md §8.
-->

---

## What was not done, and why

- The 20-notice extraction number is delivered with AI-assisted labels (micro P 0.9873 / R 0.9750 / F1 0.9811); clinical sign-off is explicitly not pursued.
- The source disagreements are machine-annotated; clinical sign-off is explicitly not pursued.
- The document-version panel is built on web and mobile, including a side-by-side comparison of any two snapshots; an as-of view is not, because the archive has no validity interval.
- Judge-based generation metrics are measured over the committed answers with a cached judge (94.2% faithfulness over 199/200 answers, citation precision 87.0%); no human agreement measurement exists.
- The suite-wide live `pass^3` run: only the two no-stub evals ran on 2026-12-10; the eight stub-based evals are refused because the channel does not grant `allowToolStubs`.
- Human spot checks of the name fixture and chain dataset: each needs its own measurement.

<!--
Say: this list is deliberate. Every absent item has a reason and a next step, and none of them is replaced by a generated example.

If asked why not just generate the missing labels: a label nobody reviewed measures nothing. The project prefers an honest gap.

If asked for evidence, open: docs/SUBMISSION.md (B2, B5, B6, E) and docs/DEFENSE.md §2 (9:30-11:00).
-->

---

## Closing

- The system answers from a fixed, sourced corpus and abstains when the evidence is insufficient.
- The measurements are separated: retrieval, name resolution, graph reasoning, chains and the answer contract each have their own artifact.
- The limits are documented with the same care as the results: no live pass^3, no OCR claim, no invented labels.
- Next: human spot checks, the remaining stub-based evals for a suite-wide pass^3, and, only if the archive gains a validity interval, an as-of version view.
- Every claim in this deck maps to a file in `docs/SUBMISSION.md`.
- Thank you; questions.

<!--
Say: close on the rule, not on a percentage: no source, no answer. Then invite questions and point to the artifact for each claim.

If asked for the single biggest weakness: the candidate graph is not publishable yet, the name fixture is not human spot-checked, and eight of the ten trajectory evals are unmeasured because they stub tools. Each has a named next step.

If asked for evidence, open: docs/SUBMISSION.md, FINAL-VERIFICATION.md, and docs/DEFENSE.md §3 (likely questions).
-->

---

## Deck maintenance

- Back matter, not presented: this slide is for whoever maintains the deck.
- Render the deck with the pinned CLI (produces a PowerPoint `.pptx`, not a PDF):
  `bun x --bun @marp-team/marp-cli@4.5.1 docs/DEFENSE-SLIDES.md --pptx -o docs/Pharmeazor-defence.pptx`.
- Marp renders each slide into the PPTX as a page image, so the deck presents
  correctly but its text is not editable in PowerPoint. Editable export
  (`--pptx-editable`) needs LibreOffice, which is absent here; the Markdown
  source remains the editable form.
- Presenter notes are HTML comments: use Marp presenter mode or export with notes.
- Numbers are copied from the source documents; change the document first, then this deck, never the reverse.
- The recorded backup video is still to be produced; this deck is the live script.

<!--
Say: nothing; this slide is back matter. It records how to render the deck and that the backup video does not exist yet.

If asked for evidence, open: docs/DEFENSE.md (the run sheet this deck follows) and docs/SUBMISSION.md (the numbers' sources).
-->
