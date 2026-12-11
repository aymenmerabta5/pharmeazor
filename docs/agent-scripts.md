# Agent scripts: autonomous chaining and the retrieval principal

- **Status (2026-12-10):** three scripts are authored in
  `apps/harness/evals/agent-scripts/` and ran against the real agent loop with the real tools:
  **3 passed, 7 gates passed**. Verbatim transcripts are in
  `tooling/agent-scripts/transcripts/`. The deterministic stub mode is authored but **unmeasured**:
  Eve 1.0.1 refused it locally with `Tool stubbing is not permitted for this caller.`
- **Status (2026-12-11, live stack):** with Postgres, Neo4j and the TEI servers running, the same
  three scripts passed with **successful real tool chains** (S1 2/2, S2 2/2, S3 3/3, every tool call
  `completed`): the register DCI fed the interaction lookup, the brand-miss retry hit the corpus,
  and the dose tool computed 300 mg against a stated 250 mg. Transcripts are in
  `tooling/agent-scripts/transcripts-live/`.
  Known flake: S2 exceeded the 120 s eval timeout on the first suite run and passed isolated.
- **Scope:** end-to-end agent behaviour (planning, tool choice and order, argument construction,
  final answer) and the harness-side principal boundary.
- **Not in scope:** retrieval quality, clinical correctness of the corpus, or a full data-backed
  demonstration - the project's backing services are not running in this environment.

## 1. What a script is

A script is one Eve eval in `apps/harness/evals/agent-scripts/`. It sends one prompt to the real
agent, asserts that the agent (not the script) chose at least two tools in a meaningful order, and
writes a transcript from the recorded turn. Nothing in the prompt names a tool implementation
order: the model decides what to call, how often to retry, and when to stop.

Each script has two modes:

| Mode             | Selection                 | Tool boundary                                                                   |
| ---------------- | ------------------------- | ------------------------------------------------------------------------------- |
| real tools       | `AGENT_SCRIPTS_MODE=real` | No stubs. Every tool executes its real implementation.                          |
| stubbed boundary | default                   | `t.session({ stubs })` returns committed fixtures from `evals/lib/fixtures.ts`. |

The stub mode needs a caller granted `allowToolStubs` (see section 5). The real mode needs a
credential for the configured model provider and whatever services the tools call.

## 2. The three scripts

| Script                    | Prompt intent                                                                                                                           | Tools the agent must choose                                                                                         | What it proves                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `s1-brand-to-interaction` | Is DOLIPRANE 500 mg registered, what is its DCI, does it interact with warfarin?                                                        | `lookup_algerian_registry` then `check_interaction` (and `search_medical_corpus` when it wants product information) | The register is consulted before the interaction check. In stub mode the interaction stub only answers a `parac*` input, so the check cannot pass without the substance from the register row. |
| `s2-brand-to-corpus`      | A patient asks for the DOLIPRANE 500 mg dosage. Search the corpus; if the brand is absent, resolve it in the register and search again. | `search_medical_corpus` then `lookup_algerian_registry` then `search_medical_corpus`                                | The agent retries retrieval with the resolved substance instead of answering a brand question from memory after an empty result.                                                               |
| `s3-dose-verification`    | A 20 kg child, 15 mg/kg per dose, a colleague wrote 250 mg: compute and verify.                                                         | `search_medical_corpus` then `calculate_dose`                                                                       | The agent retrieves the regimen, delegates the arithmetic to the exact dose tool, and reports the 250 mg stated dose as a mismatch with 300 mg instead of bending the calculation.             |

`calculate_dose` is a local tool, so it executes for real in both modes. The corpus, register and
interaction tools cross the network in real mode and are the stubbed ones in stub mode.

## 3. Recorded run (2026-12-10, this checkout)

Command, from `apps/harness` (PowerShell):

```powershell
$env:AGENT_SCRIPTS_MODE="real"
bun --env-file=../../.env.local run eval agent-scripts
```

Result: `Results: 3 passed (3 total)` / `Gates: 7 passed`.

| Script | Tool calls recorded, in order                                | Successful calls | Reply                                                                                                          |
| ------ | ------------------------------------------------------------ | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| S1     | registry x3, interaction x3, corpus x2 (8 calls, all failed) | none             | Says registration, DCI and interaction cannot be confirmed because the register and Thesaurus are unavailable. |
| S2     | corpus, registry (2 calls, both failed)                      | none             | Says the services did not answer and it will not invent a dosage.                                              |
| S3     | corpus x3 (failed) then `calculate_dose` (completed)         | `calculate_dose` | 300 mg computed, 250 mg is 50 mg under it, `matches: false`, pharmacist-review notice repeated.                |

### What was real and what was stubbed

- **Real:** the model's planning and tool choice, the Eve agent loop, tool input validation, every
  tool's `execute`, principal resolution from the session, the signed internal envelope, the HTTP
  call to the running Next.js application, and the application routes' own error handling. The
  application returned typed errors (`REGISTRY_UNAVAILABLE`, `INTERACTION_UNAVAILABLE`,
  `RETRIEVAL_EMBEDDING_FAILED`), which also proves the envelope signature verified - an unsigned or
  tampered request gets `401 invalid_retrieval_signature` instead.
- **Stubbed:** nothing in the recorded runs.
- **Unavailable in this environment:** the project Postgres (port 5434 refuses connections),
  Redis, Neo4j, the embedding server and Docker. A Postgres listens on 5432 but it is not the
  project's database. The Next.js app runs on port 3000, so tools reach it and it reports its own
  unavailability.
- **What the recorded run therefore does not prove:** a successful DCI handoff from the register
  to the interaction lookup (S1), or a successful retrieval retry (S2). Those steps are asserted
  only in the unmeasured stub mode. S3 does prove the real local dose computation and the
  mismatch report.

## 4. How to replay

From `apps/harness`:

```powershell
# Real tools (records what the environment allows; overwrites the transcripts)
$env:AGENT_SCRIPTS_MODE="real"
bun --env-file=../../.env.local run eval agent-scripts

# Deterministic stubbed boundary (needs an allowToolStubs caller, see section 5)
Remove-Item Env:AGENT_SCRIPTS_MODE
bun --env-file=../../.env.local run eval agent-scripts
```

`bun --env-file` hands the local configuration to the process; no value from `.env.local` is read
or printed by the scripts. `AGENT_SCRIPTS_OUTPUT` can point the transcripts elsewhere.

A replay on a machine with the full stack (Docker, Postgres, the embedding service and Neo4j)
exercises the data path the recorded run could not. A replay with a stub-capable caller exercises
the deterministic chain. In every case the transcript header states the mode and the components
that were real.

## 5. Why stub mode is unmeasured here

`eve eval` authorizes its local server through `localDev()`. In Eve 1.0.1 tool stubs require
`allowToolStubs: true` in the route authentication result; only an authenticator can grant it
(a Vercel OIDC service subject via `eveVercelOidc`, or a custom authenticator that wraps
`localDev()`). `apps/harness/agent/channels/eve.ts` does not grant it, so the local eval host is
refused:

```text
✗  agent-scripts/s3-dose-verification
  Tool stubbing is not permitted for this caller.
```

The scripts were not re-authorized or edited to make the stubs pass. They remain unmeasured until
a stub-capable eval deployment exists, exactly like the existing stub-based evals recorded in
`docs/AGENT-EVALS.md`.

## 6. Adversarial principal

`apps/harness/tests/principal-override.test.ts` (13 tests) attacks the two harness-side doors:

- **Tool input.** Extra fields a compromised model might add - `principalId`, `principal`,
  `tenantId`, `ownerId`, `scope`, `roles`, a nested `request` - never change the signed envelope:
  it always carries the principal resolved from `ctx.session.auth`. The active caller wins over
  the session initiator; the initiator is used only when the turn has no caller; a session with no
  principal is refused before any HTTP request.
- **Request payload.** A principal-shaped field inside the payload stays inside `request`, which
  the receiver never reads as the caller identity. Typed client inputs drop identity fields even
  when a caller passes them past the type system.
- **Forged envelope.** The signature covers the principal inside the body, so a captured
  signature cannot be replayed onto a swapped principal; a signature made with the raw shared
  secret (instead of the derived key) and one captured for another route or method are rejected.

The receiver half lives in `packages/api/src/internal/signed-envelope.ts` and is verified by
`packages/api/tests/retrieval-http.test.ts`; `internal-auth.test.ts` asserts the envelope's
binding invariants (method, path, body, principal, raw-secret rejection) and
`retrieval-client.test.ts` pins the shared fixed vector, so both sides fail together if the
construction drifts.

## 7. Honest limits

- One attempt per script on one model; `pass^3` is not measured. The model is stochastic, so a
  replay can choose a different number of retries or a different tool order.
- The transcripts are snapshots of a shared, changing working tree. The header of each file
  records its date and mode; re-running overwrites it.
- No recorded run reached clinical data. The scripts demonstrate the chaining behaviour and the
  transport/principal path, not the corpus or register content.
