# Data retention and purge procedure

This document states the retention rule for user conversation data and the
manual procedure that enforces it. There is currently **no automated purge
job and no purge script** in this repository: `retire` only stamps a
timestamp (see `packages/api/src/harness/ownership-adapter.ts`), and no
`package.json` script deletes retired conversations. Until a purge worker is
implemented, an operator runs the procedure below. A legal hold overrides
every horizon here: held sessions are skipped and the hold is recorded in the
operator log.

## What is retained

| Store                        | Location                                                                                                                                | Notes                                                                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account and login sessions   | Better Auth tables (`users`, `sessions`, …)                                                                                             | Deleted through the existing account-deletion flow; `packages/auth/src/account-deletion.ts` wraps user deletion in one transaction and refuses with `ACCOUNT_DELETION_RESTRICTED` when retained records still reference the user.  |
| Agent conversation ownership | `eve_agent_sessions` (`packages/database/src/schema/eve.ts`)                                                                            | One row per durable Eve session, owned by user/organization/team. `retired_at` is stamped when the owner retires the conversation; the row is kept, and retired sessions fail authorization and disappear from conversation lists. |
| Conversation shares          | `agent_conversation_shares`                                                                                                             | Plain-text transcript snapshots. Revoking a link stamps `revoked_at` and the link stops resolving immediately, but the row stays for audit by design.                                                                              |
| Runtime replay state         | `eve_agent_runtime_sessions`, `eve_agent_runtime_events`                                                                                | Latest-event fence and append-only event log used for callback replay. `eve_session_id` is plain text here, **not** a foreign key, so deleting a session row does not cascade into these tables.                                   |
| Model-call accounting        | `agent_ai_usage`                                                                                                                        | One row per provider call. `user_id` is `ON DELETE SET NULL`, so usage rows survive account deletion de-linked from the user but still keyed by `eve_session_id`.                                                                  |
| Admission leases             | `eve_agent_admissions`                                                                                                                  | Short-lived paid-operation leases; expired rows are pruned opportunistically by the adapter.                                                                                                                                       |
| Eve durable workflow state   | The `eve_workflow_data` volume mounted at `apps/harness/.eve/.workflow-data` (`compose.production.yml`, see `docs/EVE_SELF_HOSTING.md`) | The actual session transcripts/state. It is outside PostgreSQL and is **not** touched by any database cascade or by account deletion.                                                                                              |
| Model provider copies        | The configured provider (`AGENT_MODEL_PROVIDER`: OpenRouter by default, or Groq)                                                        | Pasted text sent to the harness model leaves this deployment. Retention at the provider is governed by that provider's terms, not by this document; this is why prescription intake warns against real identifiers.                |

## Retention rule

1. **Active conversations** are retained while the account is active.
2. **Retired conversations** (`eve_agent_sessions.retired_at` set) enter a
   **90-day purge horizon**. After `retired_at + 90 days` the conversation —
   ownership row, runtime rows, usage rows and Eve workflow state — is
   deleted by the manual procedure below. Retiring is reversible only in the
   sense that the row still exists during the horizon; nothing in the app
   re-activates a retired session.
3. **Revoked shares are the audit exception.** A revoked share row is not
   deleted on the conversation clock while its session is retained. When the
   session itself is purged, the audit fields (share id, token, content hash,
   created/revoked timestamps, owner ids) are first copied to the operator
   audit log; the transcript snapshot is not copied and is deleted with the
   row. Active (non-revoked) shares of a purged session are deleted with it.
4. **Account deletion** removes the account through the existing flow and
   cascades where foreign keys exist (`eve_agent_sessions`,
   `agent_conversation_shares` and `eve_agent_admissions` cascade on user
   deletion). Everything without a cascade — runtime events/sessions, AI
   usage rows and the Eve workflow volume — must be cleaned up explicitly
   using the checklist below.
5. **Backups** keep deleted rows until the backup rotation expires them.
   Deletion from live tables is immediate; deletion from backups follows
   the rotation in `docs/BACKUP.md`: pgBackRest PITR keeps ~28 days of
   chains/WAL, weekly logical dumps expire after 90 days, and Eve workflow
   snapshots expire after 35 days.

## Manual procedure: purge retired conversations older than 90 days

Run during a maintenance window with the application stopped if the Eve
volume step is included. Take the operator's usual pre-delete database
backup first.

1. List candidates:

   ```sql
   SELECT eve_session_id, user_id, retired_at
   FROM eve_agent_sessions
   WHERE retired_at < now() - interval '90 days'
   ORDER BY retired_at;
   ```

2. Copy the audit fields of every revoked share on those sessions to the
   operator audit log (do not copy `transcript`):

   ```sql
   SELECT s.id, s.token, s.content_hash, s.created_at, s.revoked_at,
          s.user_id, s.eve_session_id
   FROM agent_conversation_shares s
   JOIN eve_agent_sessions e USING (eve_session_id)
   WHERE e.retired_at < now() - interval '90 days'
     AND s.revoked_at IS NOT NULL;
   ```

3. Delete the non-cascading rows for the candidate sessions, then the
   session rows (which cascade to their shares), in one transaction:

   ```sql
   BEGIN;
   CREATE TEMP TABLE purge_sessions ON COMMIT DROP AS
     SELECT eve_session_id FROM eve_agent_sessions
     WHERE retired_at < now() - interval '90 days';

   DELETE FROM eve_agent_runtime_events
     WHERE eve_session_id IN (SELECT eve_session_id FROM purge_sessions);
   DELETE FROM eve_agent_runtime_sessions
     WHERE eve_session_id IN (SELECT eve_session_id FROM purge_sessions);
   DELETE FROM agent_ai_usage
     WHERE eve_session_id IN (SELECT eve_session_id FROM purge_sessions);
   DELETE FROM eve_agent_admissions
     WHERE eve_session_id IN (SELECT eve_session_id FROM purge_sessions);
   DELETE FROM eve_agent_sessions
     WHERE eve_session_id IN (SELECT eve_session_id FROM purge_sessions);
   COMMIT;
   ```

   Never delete runtime events for a session that is not retired: they are
   the replay fence that keeps lifecycle callbacks idempotent.

4. Eve workflow state: with the app stopped, inspect the
   `eve_workflow_data` volume mount (`apps/harness/.eve/.workflow-data`) and
   remove only the state belonging to the purged session ids. There is no
   repository tooling that maps a session id to volume entries, so verify
   the layout against the deployed Eve version before deleting anything;
   when in doubt, stop and escalate rather than wiping the volume.
5. Restart, confirm a fresh conversation works, and record the purge in the
   operator log (date, horizon, session count). Verify the candidate query
   from step 1 now returns zero rows for the purged ids.

## Manual procedure: account deletion checklist

1. **Before deletion**, capture the account's session ids and revoked-share
   audit fields (steps 1–2 above with `WHERE user_id = '<user id>'` on
   `eve_agent_sessions`, and the share query for those sessions). Account
   deletion cascades the ownership and share rows away, so this list is the
   only remaining handle on the non-cascading stores.
2. Delete the account through the normal in-app flow. Do not delete the
   `users` row by hand: the transactional plugin in
   `packages/auth/src/account-deletion.ts` must run, and retained-record
   references correctly block deletion with `ACCOUNT_DELETION_RESTRICTED`.
3. Delete the captured sessions' non-cascading rows:
   `eve_agent_runtime_events`, `eve_agent_runtime_sessions`,
   `agent_ai_usage` (its `user_id` was set to null by the cascade; delete by
   the captured `eve_session_id`s), and any `eve_agent_admissions` left with
   those session ids.
4. Remove the captured sessions' Eve workflow state from the
   `eve_workflow_data` volume as in step 4 of the purge procedure.
5. Verify: no `eve_agent_sessions` rows for the user, no runtime or usage
   rows for the captured session ids, and the revoked-share audit fields
   were copied to the operator log.
6. Note in the operator log that copies may persist in backups until the
   backup rotation expires them.

## Security note: legacy share snapshots

Shares created before server-side share sanitization stored the transcript
exactly as the client sent it (`agent_conversation_shares.transcript`). An
honest client already replaced evidence-blocked assistant answers with the
withheld placeholder, but a legacy snapshot can still carry raw blocked
assistant text at rest, because the server did not verify it at creation.

What protects readers now:

- **Reads re-derive.** `getAgentConversationShare`
  (`packages/api/src/harness/shares.ts`) stamps a server-derived `blocked`
  verdict on every assistant entry of a sanitized snapshot. A legacy
  snapshot (assistant entries without the flag) is re-derived at read time
  from its source Eve session while that session still replays; when it no
  longer replays, unverified assistant entries are withheld fail-closed.
  The same derivation runs before a share fork is seeded, so a fork never
  resurrects blocked text. Neither path rewrites the stored row.
- **New shares are sanitized at creation.** Creation replays the owned Eve
  session server-side, derives each verdict, and stores only the withheld
  placeholder (with `blocked: true`) for blocked entries. When the replay
  is unavailable, creation fails instead of storing unverified text.

Residual risk and revocation: until a legacy row is revoked or purged, its
raw blocked text remains in `agent_conversation_shares.transcript` at rest
(it is never served raw by the viewer or fork paths above). Revoke legacy
links that predate server-side sanitization when they are found:

- Owner self-service: the share manager in the web/mobile agent UI calls
  `DELETE /api/agent/shares?id=<shareId>` (one link) or
  `DELETE /api/agent/shares?all=true` (every active link), backed by
  `deleteAgentConversationShare` / `deleteAllAgentConversationShares` in
  `packages/api/src/harness/shares.ts`. Revocation stamps `revoked_at` and
  the link stops resolving immediately (viewer and fork answer 404); the
  row stays for audit per the retention rule above.
- Operator bulk revocation for a known session or owner:

  ```sql
  UPDATE agent_conversation_shares
  SET revoked_at = now()
  WHERE revoked_at IS NULL
    AND eve_session_id = '<eve-session-id>';
  ```

  Record the revocation in the operator log like any other purge step.

## Limitations

- Enforcement is manual until a purge worker exists; this document is the
  rule and the runbook, not an automation claim.
- Per-session cleanup inside the Eve workflow volume is operator-verified
  manual work; no code in this repository performs it.
- Model-provider retention is outside this deployment's control and is
  governed by the configured provider's terms.
