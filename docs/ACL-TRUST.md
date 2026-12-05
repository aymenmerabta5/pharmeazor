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
   `tooling/collection-lab/data/metadata/sources.csv`.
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
