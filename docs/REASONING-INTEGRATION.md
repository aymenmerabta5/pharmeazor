# Reasoning integration — Person 1 → Person 2 → Person 3

- **Status:** implemented integration contract; live Neo4j/Postgres verification is environment-dependent.
- **Owner:** Person 3 (LLM reasoning integration), using the actual Person 1 conclusion engine and Person 2 graph adapter.
- **Normative inputs:** [`KG.md`](./KG.md), [`reasoning-evaluation.md`](./reasoning-evaluation.md), `tooling/rules/REASONING-RULES.md`.

## Flow

```text
User question
  → published Neo4j graph reader (Person 2)
  → deterministic conclusion engine (Person 1)
  → Person 3 evidence bundle + prompt
  → Groq structured answer
  → server-side validation
  → validated answer or deterministic fallback
```

## What each side supplies

### Person 1 — rule engine

`packages/modules/src/retrieval/reasoning/conclusion.ts` exposes
`evaluateReasoningConclusion(input)`. The input is exactly
`ReasoningConclusionInput` from `evidence-audit.ts`:

- an optional validated graph path,
- asserted claims with `registry_fact` or `text_span` evidence,
- an optional absence request with the graph build identity and edge counts.

The engine emits these verdicts by code:

| Verdict                   | Rule      |
| ------------------------- | --------- |
| `supported`               | R-01      |
| `not_recorded`            | R-02/R-11 |
| `conflict`                | R-12      |
| `excluded_unpublished`    | R-07/R-11 |
| `disallowed_relationship` | R-07      |
| `unsupported_depth`       | R-07      |

It abstains with `verdict: null` where no adopted label applies. It does not
emit `supported_truncated`, `ambiguous_entity`, `ambiguous_dossier`,
`multi_membership`, `no_meaningful_path`, or `invalid_citation`; those labels
remain adoption/scoring surfaces until their contracts are implemented.

### Person 2 — graph evidence

The current adapters are:

- `packages/api/src/adapters/retrieval/graph-reasoning.ts` — entity resolution,
  bounded directed paths, and `assembleGraphReasoningEvidenceBundle`;
- `packages/api/src/adapters/reasoning/graph-bundle.ts` — published one-hop
  graph bundle read by the runtime reasoning service.

The runtime graph evidence must carry the published lifecycle triple and
schema version on every node and edge, plus the registry chain
`REGISTERED_IN → Source {sourceId, authorityLevel}` for registry facts. The
independent build identity comes from the registry-graph manifest, configured
with `RETRIEVAL_GRAPH_MANIFEST`:

```dotenv
RETRIEVAL_GRAPH_MANIFEST=tooling/cleaning-lab/output/registry-graph/manifest.json
```

Without the manifest the adapter keeps the explicit `evidence_only` fallback;
it never invents a build ID or artifact SHA-256.

### Person 3 — LLM integration

The runtime bundle carries the Person 1 conclusion as
`ReasoningEvidenceBundle.conclusion`. The service:

1. validates evidence lifecycle, identity, citations, URLs, and conflicts;
2. rejects a conclusion that disagrees with the verified conflicts;
3. makes the conclusion verdict authoritative; the model cannot replace it;
4. renders the deterministic verdict, applied rule, reason code, and message
   into the prompt;
5. rejects an answer whose verdict, claims, citations, relationships, or
   numbers do not match the verified bundle;
6. returns a deterministic fallback on any failure.

The model remains an explanation layer only. It never chooses a conflict
winner, never strengthens an abstention, and never supplies a citation or URL
that is not in the verified bundle.

## Evidence attachment lifecycle

As of 2026-12-05 the producer writes a complete lifecycle and schema version on
every `:Evidence` node and `HAS_EVIDENCE` edge:

- the importer writes `unpublished / pending / quarantined` plus
  `schemaVersion = kg-v1`;
- `retrieval:graph:publish -- --run-id <id> --approval <file> --apply`
  requires the exact approval hash recorded on the import run and promotes the
  run to `published / approved / promoted`;
- the reader still gates the attached published `GraphEntity`, so an
  unpublished attachment is never served.

The reviewed subset in
`tooling/retrieval-lab/eval/graph-population/approval.json` is now imported and
published: 1,746 entities, 5,294 relationships, 23,444 Evidence nodes,
38,032 `HAS_EVIDENCE` edges and 3,344 `MENTIONS` edges. The live reader returns
text-evidence facts for a matching question. Registry-fact reasoning still
needs the independent registry manifest identity; it does not depend on
attachment publication. Person 1
countersigned the earlier no-lifecycle behavior on 2026-12-04 and countersigned
this 2026-12-05 change the same day
(`tooling/rules/REASONING-RULES.md` §5.1/§6).
