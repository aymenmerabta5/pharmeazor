# ACL and trust-anchor decision record

- **Status:** accepted for the current corpus; security-reviewer countersign pending.
- **Date:** 2026-12-05.
- **Scope:** retrieval corpus, registry graph, and the reasoning evidence path.

## Current corpus decision

The current corpus is the public Algerian register and public official
documents. It contains **no patient data and no restricted tenant collection**.
The project owner therefore records one ACL for every indexed document and
chunk:

```text
acl = public
```

No per-principal or per-tenant filter is applied to this public corpus. The
principal is still resolved server-side from the authenticated session and is
never read from a request body or model output. A future restricted collection
must add ACL storage and apply the filter inside both retrieval arms before
ranking; treating a restricted source as public is forbidden.

## Trust anchors

1. **Application principal** — the authenticated actor resolved by the server.
2. **Source registry** — the `sourceId` and `authorityLevel` recorded by
   the collection lab's canonical
   `tooling/collection-lab/config.yaml` and its derived
   `data/metadata/sources.csv` cache.
3. **Register projection** — the deterministic graph build identity
   (`buildId`, artifact SHA-256) from the registry-graph manifest.
4. **Extracted candidates** — an approval-gated population artifact, followed
   by the explicit `retrieval:graph:publish` stage.

A claim may not cite a source outside the retrieved candidate set, and the
model never chooses a trust anchor.

## Implementation state

- The retrieval service requires an authenticated principal and applies every
  query filter inside both arms before ranking.
- The source registry's authority level is attached to every candidate.
- The reasoning graph bundle gates every node and edge on the published
  lifecycle and requires the independent build identity for deterministic
  conclusions.
- `retrieval_documents.metadata` records source provenance; the current public
  ACL is a corpus-level policy, not a per-row database column. Adding restricted
  sources requires a schema and query change first.

## Technical review checklist

- [x] Corpus inventory: public Algerian register and public official documents;
      no patient data or restricted tenant collection.
- [x] Principal resolution: `packages/services/src/retrieval/retrieval.service.ts`
      rejects an empty actor id and never reads an owner or tenant from the
      request body.
- [x] Arm filters: dense and lexical filters are passed into the index queries;
      the graph arm is queried with the same filter before ranking.
- [x] Authority provenance: every candidate carries `sourceId`, `authorityLevel`
      and the citation stamp from the source registry.
- [x] Evidence gate: `packages/api/src/adapters/retrieval/graph.ts` and
      `graph-bundle.ts` require `published/approved/promoted`; the reasoning
      path requires the independent build identity.
- [x] Population gate: extracted candidates require the recorded approval hash
      and the explicit `retrieval:graph:publish` stage.
- [ ] Security-reviewer countersignature.

## Countersignature

- **Status:** pending.
- **Owner decision (2026-12-05):** the countersignature remains pending and is
  not waived.
- **Required role:** security reviewer.
- **Scope:** the public-corpus ACL, the four trust anchors, and the implementation
  checklist above.
- **Recorded by:** project owner as `Project owner`; no personal name is stored.
- **Note:** this record is not a substitute for the reviewer's independent
  verification. Do not mark it countersigned until that review is recorded.
