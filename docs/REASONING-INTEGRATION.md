# Reasoning integration — graph evidence, deterministic conclusions, LLM explanation

- **Status:** implemented integration contract; live Neo4j/Postgres verification is environment-dependent.
- **Normative inputs:** [`KG.md`](./KG.md), [`reasoning-evaluation.md`](./reasoning-evaluation.md), `tooling/rules/REASONING-RULES.md`.

## Flow

```text
User question
  → published Neo4j graph reader
  → deterministic conclusion engine
  → evidence bundle + prompt
  → Groq structured answer
  → server-side validation
  → validated answer or deterministic fallback
```

## Deterministic conclusion engine

`packages/modules/src/retrieval/reasoning/conclusion.ts` exposes
`evaluateReasoningConclusion(input)`. The input type is
`ReasoningConclusionInput`, defined in that file; its claim and absence fields
reuse the evidence types from `evidence-audit.ts`:

- an optional validated graph path,
- asserted claims with `registry_fact` or `text_span` evidence,
- an optional absence request with the graph build identity and edge counts.

The engine emits these verdicts by code:

| Verdict                   | Rule |
| ------------------------- | ---- |
| `supported`               | R-01 |
| `not_recorded`            | R-02 |
| `conflict`                | R-12 |
| `excluded_unpublished`    | R-11 |
| `disallowed_relationship` | R-07 |
| `unsupported_depth`       | R-07 |

It abstains with `verdict: null` where no adopted label applies. Labels that
need a contract outside this engine are not assigned here: `supported_truncated`
and `ambiguous_entity` are adapter results, `multi_membership` is emitted by the
graph adapter, `invalid_citation` is a fallback reason, and
`ambiguous_dossier`, `no_meaningful_path`, and `unverified_evidence` remain
adopted-but-unimplemented.

## Graph evidence

The current adapters are:

- `packages/api/src/adapters/retrieval/graph-reasoning.ts` — entity resolution,
  bounded directed paths, and `assembleGraphReasoningEvidenceBundle`;
- `packages/api/src/adapters/reasoning/graph-bundle.ts` — published one-hop
  graph bundle read by the runtime reasoning service;
- `packages/api/src/adapters/reasoning/conclusion-bridge.ts` — converts the
  runtime bundle into the deterministic conclusion input.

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

## LLM integration

The runtime bundle carries the deterministic conclusion as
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
`tooling/rules/approvals/graph-population/approval.json` is imported and
published: 1,746 entities, 5,294 relationships, 23,444 Evidence nodes,
38,032 `HAS_EVIDENCE` edges and 3,344 `MENTIONS` edges. The live reader returns
text-evidence facts for a matching question. Registry-fact reasoning still
needs the independent registry manifest identity; it does not depend on
attachment publication. The lifecycle decision is recorded in
`tooling/rules/REASONING-RULES.md` §5.1/§6.

## Current verification status

The scenario dataset is pinned to the build recorded in
`tooling/rules/eval/reasoning-scenarios/manifest.json`
(`ea87ae00…`, SHA-256 `37020c85…`, 3,156 nodes / 12,676 edges, 383 document
nodes). The scenario manifest records verification of 48 facts, 486
properties, 220 explicit comparisons, 9 skipped assertions, 9 warnings, and 0
fact failures for that build.

The local registry artifact in
`tooling/cleaning-lab/output/registry-graph/registry-graph.json` is the
2026-12-09 rebuild (`851718…`, SHA-256 `0f435d…`, 3,164 nodes / 14,846 edges,
including 383 document nodes). It was built after the source-authority
correction, so it records `SANTE_MSP = 1` and `PHARMNET_CATALOG = 4`. A fresh
`bun run reasoning:scenarios:verify` against it
verifies 48 facts, 486 properties and 220 explicit comparisons with 9 skipped
assertions, 9 warnings and 0 fact-level failures, but fails the two
manifest-identity checks. The pinned artifact is not present in this checkout,
so the recorded verifier run cannot be re-executed against it here.

The 2026-12-09 rescore (`results/score-2026-12-09.json`) passes 12/12 scenarios
and 13/13 labels against the local artifact after the RS-06 fix. It remains
provisional because the artifact is not the pinned `ea87ae…` build.
