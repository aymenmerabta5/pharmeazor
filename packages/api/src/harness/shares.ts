import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, type SQL } from "drizzle-orm";
import { db } from "@repo/database";
import {
  agentConversationShares,
  eveAgentSessions,
  type ConversationShareEntry,
} from "@repo/database";
import { isValidEveSessionId } from "@repo/services/harness";
import { agentConversationOwnerCondition, type AgentConversationOwner } from "./conversations";
import { configuredBrowserOrigin } from "./policy";
import { fallbackConversationTitle } from "./title";

const MAX_SHARED_ENTRIES = 60;
const MAX_ENTRY_CHARS = 8_000;
const MAX_TOTAL_CHARS = 120_000;
const MAX_SHARES = 100;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const SHARE_GENERATION_ATTEMPTS = 3;

/** One message a public reader may see. Text only, by design. */
export interface AgentShareTranscriptEntry {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface AgentShareSummary {
  readonly id: string;
  readonly token: string;
  readonly url: string;
  readonly title: string;
  readonly eveSessionId: string;
  readonly createdAt: string;
}

export interface AgentShareView {
  readonly token: string;
  readonly title: string;
  readonly createdAt: string;
  readonly transcript: readonly AgentShareTranscriptEntry[];
}

export type AgentShareCreateResult =
  | { readonly ok: true; readonly share: AgentShareSummary }
  | { readonly ok: false; readonly code: "invalid_transcript" | "conversation_not_found" };

/**
 * Ownership scoping for a share row.
 *
 * `agentConversationOwnerCondition` is bound to the session table, so it cannot
 * be reused here: referencing its columns would join every session and let one
 * matching row authorize an unrelated share.
 */
function shareOwnerCondition(owner: AgentConversationOwner): SQL {
  return and(
    eq(agentConversationShares.userId, owner.userId),
    owner.organizationId === null
      ? isNull(agentConversationShares.organizationId)
      : eq(agentConversationShares.organizationId, owner.organizationId),
    owner.teamId === null
      ? isNull(agentConversationShares.teamId)
      : eq(agentConversationShares.teamId, owner.teamId),
  ) as SQL;
}

function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function newShareToken(): string {
  return randomBytes(32).toString("base64url");
}

function shareUrl(token: string): string {
  const origin = configuredBrowserOrigin();
  return (origin ?? "") + "/share/" + encodeURIComponent(token);
}

function entryId(index: number, text: string): string {
  return "share-" + index + "-" + hashText(text).slice(0, 12);
}

/**
 * Normalizes the snapshot the owner sends.
 *
 * The browser projects the transcript it already renders, which keeps the
 * public page identical to what the owner sees. Anything outside the text-only
 * contract is rejected rather than silently dropped, so a share can never
 * claim to contain a message it does not store.
 */
export function normalizeShareTranscript(value: unknown): AgentShareTranscriptEntry[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SHARED_ENTRIES) {
    return null;
  }
  const transcript: AgentShareTranscriptEntry[] = [];
  let total = 0;
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
    const role = Reflect.get(entry, "role");
    const text = typeof Reflect.get(entry, "text") === "string" ? Reflect.get(entry, "text") : "";
    const trimmed = text.trim();
    if (role !== "user" && role !== "assistant") return null;
    if (!trimmed || trimmed.length > MAX_ENTRY_CHARS) return null;
    total += trimmed.length;
    if (total > MAX_TOTAL_CHARS) return null;
    transcript.push({ id: entryId(index, trimmed), role, text: trimmed });
  }
  return transcript;
}

function toSummary(row: {
  id: string;
  token: string;
  title: string;
  eveSessionId: string;
  createdAt: Date;
}): AgentShareSummary {
  return {
    id: row.id,
    token: row.token,
    url: shareUrl(row.token),
    title: row.title,
    eveSessionId: row.eveSessionId,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Stores a read-only snapshot of an owned conversation.
 *
 * Re-sharing an unchanged transcript returns the existing active link instead
 * of creating a duplicate. A changed transcript creates a new snapshot; the
 * older link keeps showing exactly what it was shared with.
 */
export async function createAgentConversationShare(input: {
  readonly owner: AgentConversationOwner;
  readonly eveSessionId: string;
  readonly transcript: unknown;
}): Promise<AgentShareCreateResult> {
  const transcript = normalizeShareTranscript(input.transcript);
  if (!transcript) return { ok: false, code: "invalid_transcript" };
  if (!isValidEveSessionId(input.eveSessionId)) {
    return { ok: false, code: "conversation_not_found" };
  }
  const sessions = await db
    .select({
      title: eveAgentSessions.title,
      updatedAt: eveAgentSessions.updatedAt,
    })
    .from(eveAgentSessions)
    .where(
      and(
        eq(eveAgentSessions.eveSessionId, input.eveSessionId),
        agentConversationOwnerCondition(input.owner),
        isNull(eveAgentSessions.retiredAt),
      ),
    )
    .limit(1);
  const session = sessions[0];
  if (!session) return { ok: false, code: "conversation_not_found" };

  const contentHash = hashText(transcript.map((entry) => entry.role + ":" + entry.text).join("\n"));
  const title =
    session.title?.trim() ||
    fallbackConversationTitle(
      transcript.find((entry) => entry.role === "user")?.text ?? transcript[0]?.text ?? "",
    );

  const existing = await db
    .select({
      id: agentConversationShares.id,
      token: agentConversationShares.token,
      title: agentConversationShares.title,
      eveSessionId: agentConversationShares.eveSessionId,
      createdAt: agentConversationShares.createdAt,
    })
    .from(agentConversationShares)
    .where(
      and(
        eq(agentConversationShares.eveSessionId, input.eveSessionId),
        shareOwnerCondition(input.owner),
        eq(agentConversationShares.contentHash, contentHash),
        isNull(agentConversationShares.revokedAt),
      ),
    )
    .limit(1);
  if (existing[0]) return { ok: true, share: toSummary(existing[0]) };

  for (let attempt = 0; attempt < SHARE_GENERATION_ATTEMPTS; attempt += 1) {
    const inserted = await db
      .insert(agentConversationShares)
      .values({
        token: newShareToken(),
        eveSessionId: input.eveSessionId,
        userId: input.owner.userId,
        organizationId: input.owner.organizationId,
        teamId: input.owner.teamId,
        title,
        transcript,
        contentHash,
      })
      .onConflictDoNothing({ target: agentConversationShares.token })
      .returning({
        id: agentConversationShares.id,
        token: agentConversationShares.token,
        title: agentConversationShares.title,
        eveSessionId: agentConversationShares.eveSessionId,
        createdAt: agentConversationShares.createdAt,
      });
    if (inserted[0]) return { ok: true, share: toSummary(inserted[0]) };
  }
  throw new Error("A unique conversation share token could not be generated");
}

/** The owner's active shared links, newest first. */
export async function listAgentConversationShares(
  owner: AgentConversationOwner,
): Promise<AgentShareSummary[]> {
  const rows = await db
    .select({
      id: agentConversationShares.id,
      token: agentConversationShares.token,
      title: agentConversationShares.title,
      eveSessionId: agentConversationShares.eveSessionId,
      createdAt: agentConversationShares.createdAt,
    })
    .from(agentConversationShares)
    .where(and(shareOwnerCondition(owner), isNull(agentConversationShares.revokedAt)))
    .orderBy(desc(agentConversationShares.createdAt))
    .limit(MAX_SHARES);
  return rows.map(toSummary);
}

/** Revokes one link. Returns false when the owner has no such active link. */
export async function deleteAgentConversationShare(
  owner: AgentConversationOwner,
  shareId: string,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(shareId)) return false;
  const revoked = await db
    .update(agentConversationShares)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(agentConversationShares.id, shareId),
        shareOwnerCondition(owner),
        isNull(agentConversationShares.revokedAt),
      ),
    )
    .returning({ id: agentConversationShares.id });
  return revoked.length > 0;
}

/** Revokes every active link the owner has. Returns how many were revoked. */
export async function deleteAllAgentConversationShares(
  owner: AgentConversationOwner,
): Promise<number> {
  const revoked = await db
    .update(agentConversationShares)
    .set({ revokedAt: new Date() })
    .where(and(shareOwnerCondition(owner), isNull(agentConversationShares.revokedAt)))
    .returning({ id: agentConversationShares.id });
  return revoked.length;
}

function toTranscript(value: readonly ConversationShareEntry[]): AgentShareTranscriptEntry[] {
  return value.map((entry) => ({ id: entry.id, role: entry.role, text: entry.text }));
}

/** The public snapshot, or null when the token is unknown or revoked. */
export async function getAgentConversationShare(token: string): Promise<AgentShareView | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const rows = await db
    .select({
      token: agentConversationShares.token,
      title: agentConversationShares.title,
      transcript: agentConversationShares.transcript,
      createdAt: agentConversationShares.createdAt,
    })
    .from(agentConversationShares)
    .where(and(eq(agentConversationShares.token, token), isNull(agentConversationShares.revokedAt)))
    .limit(1);
  const row = rows[0];
  return row
    ? {
        token: row.token,
        title: row.title,
        createdAt: row.createdAt.toISOString(),
        transcript: toTranscript(row.transcript),
      }
    : null;
}

/**
 * The snapshot plus its source session, for the fork handler only.
 *
 * The source session id never reaches the public page or its API response.
 */
export async function resolveAgentConversationShareForFork(
  token: string,
): Promise<(AgentShareView & { readonly eveSessionId: string }) | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const rows = await db
    .select({
      token: agentConversationShares.token,
      title: agentConversationShares.title,
      transcript: agentConversationShares.transcript,
      eveSessionId: agentConversationShares.eveSessionId,
      createdAt: agentConversationShares.createdAt,
    })
    .from(agentConversationShares)
    .where(and(eq(agentConversationShares.token, token), isNull(agentConversationShares.revokedAt)))
    .limit(1);
  const row = rows[0];
  return row
    ? {
        token: row.token,
        title: row.title,
        createdAt: row.createdAt.toISOString(),
        transcript: toTranscript(row.transcript),
        eveSessionId: row.eveSessionId,
      }
    : null;
}
