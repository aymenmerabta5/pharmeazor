import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, type SQL } from "drizzle-orm";
import { db } from "@repo/database";
import {
  agentConversationShares,
  eveAgentSessions,
  type ConversationShareEntry,
} from "@repo/database";
import {
  ANSWER_WITHHELD_COPY,
  agentEvidenceHasBlock,
  agentToolOutput,
  answerWithheldCopy,
  parseReasoningResponse,
  type AgentTurnEvidenceOutputs,
} from "@repo/contracts";
import { isValidEveSessionId } from "@repo/services/harness";
import { agentConversationOwnerCondition, type AgentConversationOwner } from "./conversations";
import { configuredBrowserOrigin } from "./policy";
import { fallbackConversationTitle } from "./title";
import { configuredInternalSecret, safeUpstreamOrigin, upstreamHeaders } from "./upstream";

const MAX_SHARED_ENTRIES = 60;
const MAX_ENTRY_CHARS = 8_000;
const MAX_TOTAL_CHARS = 120_000;
const MAX_SHARES = 100;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const SHARE_GENERATION_ATTEMPTS = 3;
/** Bounded server-side Eve replay read: a share never buffers an unbounded stream. */
const MAX_STREAM_BYTES = 16 * 1024 * 1024;
const DEFAULT_STREAM_TIMEOUT_MS = 15_000;
/** Public legacy reads stay snappy: on timeout they withhold instead of hanging. */
const VIEW_STREAM_TIMEOUT_MS = 5_000;

const SEARCH_TOOL_NAME = "search_medical_corpus";
const REGISTRY_TOOL_NAME = "lookup_algerian_registry";
const INTERACTION_TOOL_NAME = "check_interaction";
const PRESCRIPTION_TOOL_NAME = "review_prescription";
const REASONING_TOOL_NAME = "reason_with_verified_evidence";

/** One message a public reader may see. Text only, by design. */
export interface AgentShareTranscriptEntry {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  /**
   * Server-derived evidence verdict (assistant entries only). `true` means
   * `text` is the withheld placeholder. Sanitized snapshots always carry a
   * boolean here; legacy snapshots omit it and are re-derived at read time.
   */
  readonly blocked?: boolean;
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
  | {
      readonly ok: false;
      readonly code: "invalid_transcript" | "conversation_not_found" | "sanitization_unavailable";
    };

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
 *
 * A client-supplied `blocked: true` claim is preserved (defense in depth: an
 * honest client can only widen withholding), but `blocked: false`/absent is
 * never trusted — `sanitizeShareTranscript` re-derives the verdict from the
 * Eve session server-side and stamps the authoritative flag.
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
    const blockedClaim = role === "assistant" && Reflect.get(entry, "blocked") === true;
    transcript.push({
      id: entryId(index, trimmed),
      role,
      text: trimmed,
      ...(blockedClaim ? { blocked: true } : {}),
    });
  }
  return transcript;
}

/** One Eve turn reconstructed from the durable stream, for evidence derivation. */
export interface EveSessionTurn {
  /** The person's text for this turn, or null when the stream records none. */
  readonly userText: string | null;
  /** The model's reply text (reply parts, in order). */
  readonly assistantText: string;
  /**
   * Texts a client entry may legitimately carry for this turn: the reply
   * prose plus, for a validated reasoning turn, the rendered validated
   * answer the chat displays instead of the prose.
   */
  readonly assistantTexts: readonly string[];
  readonly outputs: AgentTurnEvidenceOutputs;
}

const WITHHELD_COPIES: ReadonlySet<string> = new Set(Object.values(ANSWER_WITHHELD_COPY));

/** True when the text already is a canonical withheld placeholder (any locale). */
export function isWithheldCopy(text: string): boolean {
  return WITHHELD_COPIES.has(text.trim());
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Whitespace-collapsed text for turn matching only; never stored or rendered. */
function matchKey(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function textsMatch(entryText: string, candidate: string): boolean {
  const entry = matchKey(entryText);
  const server = matchKey(candidate);
  if (!entry || !server) return false;
  if (entry === server) return true;
  // The client truncates long entries with a trailing ellipsis.
  if (entry.endsWith("…")) {
    const prefix = entry.slice(0, -1).trimEnd();
    return prefix.length > 0 && server.startsWith(prefix);
  }
  return false;
}

interface TurnBuilder {
  readonly turnId: string | null;
  userText: string | null;
  readonly calls: Map<string, { name: string; output: unknown; outcome: string | null }>;
  readonly parts: Map<string, { readonly kind: string; readonly value: string }>;
  replyIds: readonly string[] | null;
}

function reasoningDisplayText(outputs: readonly Record<string, unknown>[]): string | null {
  for (const output of outputs) {
    let validated;
    try {
      validated = parseReasoningResponse(output);
    } catch {
      continue;
    }
    const answer = validated.answer.trim();
    const explanation = validated.explanation.trim();
    if (!answer) continue;
    const citationLines = validated.citations.map(
      (citation) => `[${citation.bundleId}] ${citation.label}`,
    );
    const conflictLines = validated.conflict
      ? validated.conflict.claims.map(
          (claim) => `- ${claim.sourceId}: ${claim.value} (${claim.rowReference})`,
        )
      : [];
    const truncatedLines = validated.truncated ? ["The evidence list was truncated."] : [];
    return [
      answer,
      explanation !== answer ? explanation : "",
      ...validated.limitations,
      ...validated.sourceUrls,
      ...conflictLines,
      ...citationLines,
      ...truncatedLines,
    ]
      .filter((entry, index, all) => entry && all.indexOf(entry) === index)
      .join("\n\n");
  }
  return null;
}

function completedOutputs(builder: TurnBuilder, name: string): Record<string, unknown>[] {
  const outputs: Record<string, unknown>[] = [];
  for (const call of builder.calls.values()) {
    if (call.name !== name || call.outcome !== "completed") continue;
    const output = agentToolOutput(call.output);
    if (output) outputs.push(output);
  }
  return outputs;
}

function builderToTurn(builder: TurnBuilder, assistantText: string): EveSessionTurn {
  const reasoningOutputs = completedOutputs(builder, REASONING_TOOL_NAME);
  const reasoningText = reasoningDisplayText(reasoningOutputs);
  const assistantTexts = [assistantText, ...(reasoningText ? [reasoningText] : [])].filter(
    (text) => text.trim().length > 0,
  );
  return {
    userText: builder.userText,
    assistantText,
    assistantTexts,
    outputs: {
      searchOutputs: completedOutputs(builder, SEARCH_TOOL_NAME),
      registryOutputs: completedOutputs(builder, REGISTRY_TOOL_NAME),
      interactionOutputs: completedOutputs(builder, INTERACTION_TOOL_NAME),
      prescriptionOutputs: completedOutputs(builder, PRESCRIPTION_TOOL_NAME),
      reasoningOutputs,
    },
  };
}

/**
 * Reconstructs turns from one Eve stream replay (NDJSON of fact batches).
 *
 * Only `facts` records are read: `delivery.consumed` carries the person's
 * text, `call.settled` the completed tool outputs, `content.completed` the
 * final part values, and `turn.settled.reply` the reply part ids — the same
 * facts the web/mobile clients project into messages. Progress deltas are
 * ignored because the completed facts supersede them.
 */
export function parseEveSessionTurns(streamText: string): EveSessionTurn[] {
  const builders: TurnBuilder[] = [];
  const byTurnId = new Map<string, TurnBuilder>();
  let seedBuilder: TurnBuilder | null = null;

  const builderFor = (turnId: string | null): TurnBuilder => {
    if (turnId) {
      const existing = byTurnId.get(turnId);
      if (existing) return existing;
      const created: TurnBuilder = {
        turnId,
        userText: null,
        calls: new Map(),
        parts: new Map(),
        replyIds: null,
      };
      byTurnId.set(turnId, created);
      builders.push(created);
      seedBuilder = null;
      return created;
    }
    if (!seedBuilder) {
      seedBuilder = {
        turnId: null,
        userText: null,
        calls: new Map(),
        parts: new Map(),
        replyIds: null,
      };
      builders.push(seedBuilder);
    }
    return seedBuilder;
  };

  for (const line of streamText.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let record: Record<string, unknown> | null;
    try {
      record = asRecord(JSON.parse(trimmed));
    } catch {
      continue;
    }
    if (!record || !Array.isArray(record.facts)) continue;
    for (const rawFact of record.facts) {
      const fact = asRecord(rawFact);
      if (!fact || typeof fact.type !== "string") continue;
      const data = asRecord(fact.data) ?? {};
      const scope = asRecord(fact.scope);
      const turnId = stringValue(scope?.turnId) ?? stringValue(data.turnId);

      if (fact.type === "delivery.consumed") {
        const builder = builderFor(turnId);
        const texts: string[] = [];
        if (Array.isArray(data.parts)) {
          for (const part of data.parts) {
            const record2 = asRecord(part);
            if (record2?.kind === "text" && typeof record2.text === "string") {
              texts.push(record2.text);
            }
          }
        }
        const userText = texts.join("\n").trim();
        if (userText) builder.userText = userText;
      } else if (fact.type === "call.requested") {
        const callId = stringValue(data.callId);
        if (!callId) continue;
        const builder = builderFor(turnId);
        const capability = asRecord(data.capability);
        const existing = builder.calls.get(callId);
        builder.calls.set(callId, {
          name: stringValue(capability?.name) ?? existing?.name ?? "",
          output: existing?.output,
          outcome: existing?.outcome ?? null,
        });
      } else if (fact.type === "call.settled") {
        const callId = stringValue(data.callId);
        if (!callId) continue;
        const builder = builderFor(turnId);
        const existing = builder.calls.get(callId);
        builder.calls.set(callId, {
          name: existing?.name ?? "",
          output: data.output,
          outcome: stringValue(data.outcome),
        });
      } else if (fact.type === "content.completed") {
        const partId = stringValue(data.partId);
        if (!partId) continue;
        const builder = builderFor(turnId);
        builder.parts.set(partId, {
          kind: stringValue(data.kind) ?? "text",
          value: typeof data.value === "string" ? data.value : "",
        });
      } else if (fact.type === "turn.settled") {
        const builder = builderFor(turnId);
        if (Array.isArray(data.reply)) {
          builder.replyIds = data.reply.filter(
            (entry): entry is string => typeof entry === "string",
          );
        }
      } else if (fact.type === "turn.started") {
        builderFor(turnId);
      }
    }
  }

  const turns: EveSessionTurn[] = [];
  for (const builder of builders) {
    if (builder.turnId || builder.replyIds) {
      const assistantText =
        builder.replyIds && builder.replyIds.length > 0
          ? builder.replyIds.map((id) => builder.parts.get(id)?.value ?? "").join("")
          : [...builder.parts.values()]
              .filter((part) => part.kind === "text")
              .map((part) => part.value)
              .join("\n");
      turns.push(builderToTurn(builder, assistantText));
    } else {
      // Seeded history has no turn ids: each text part is its own message.
      for (const part of builder.parts.values()) {
        if (part.kind !== "text" || !part.value.trim()) continue;
        turns.push(builderToTurn(builder, part.value));
      }
    }
  }
  return turns.filter(
    (turn) => turn.userText !== null || turn.assistantTexts.some((text) => text.trim().length > 0),
  );
}

async function readBoundedStreamText(response: Response): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_STREAM_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Fetches and reconstructs the turns of one owned Eve session, server-side.
 *
 * Returns null (never a partial list) when the replay is unavailable:
 * unconfigured origin/secret, non-OK response, oversized or undecodable body,
 * timeout, or no reconstructable turns. Callers fail closed on null.
 */
export async function fetchEveSessionTurns(
  eveSessionId: string,
  options: {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  } = {},
): Promise<EveSessionTurn[] | null> {
  if (!isValidEveSessionId(eveSessionId)) return null;
  const origin = safeUpstreamOrigin();
  const secret = configuredInternalSecret();
  if (!origin || !secret) return null;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS);
  const signal =
    options.signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
  let response: Response;
  try {
    response = await fetch(
      new URL(
        "/eve/v1/session/" +
          encodeURIComponent(eveSessionId) +
          "/stream?startIndex=0&includeTailIndex=1",
        origin,
      ),
      {
        method: "GET",
        headers: upstreamHeaders(secret),
        cache: "no-store",
        redirect: "manual",
        signal,
      },
    );
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const text = await readBoundedStreamText(response);
  if (text === null) return null;
  const turns = parseEveSessionTurns(text);
  return turns.length > 0 ? turns : null;
}

/**
 * Derives the authoritative blocked verdict for every assistant entry.
 *
 * Entries are aligned to server turns by their preceding user entry, falling
 * back to reply-text matching for a transcript truncated mid-conversation.
 * The client flag can only widen withholding; the server derivation wins in
 * both directions. An assistant entry that matches no server turn is withheld
 * (fail closed): its evidence cannot be checked, so its text must not ship.
 * Entries whose text already is a canonical placeholder keep that exact copy.
 */
export function sanitizeShareTranscript(
  entries: readonly AgentShareTranscriptEntry[],
  turns: readonly EveSessionTurn[],
  locale = "en",
): AgentShareTranscriptEntry[] {
  const placeholder = answerWithheldCopy(locale);
  const sanitized: AgentShareTranscriptEntry[] = [];
  let cursor = 0;
  let currentTurn = -1;

  const findTurn = (from: number, matches: (turn: EveSessionTurn) => boolean): number => {
    for (let index = Math.max(0, from); index < turns.length; index += 1) {
      const turn = turns[index];
      if (turn && matches(turn)) return index;
    }
    return -1;
  };

  for (const [index, entry] of entries.entries()) {
    if (entry.role === "user") {
      const anchored = findTurn(
        cursor,
        (turn) => turn.userText !== null && textsMatch(entry.text, turn.userText),
      );
      if (anchored >= 0) {
        currentTurn = anchored;
        cursor = anchored;
      } else {
        currentTurn = -1;
      }
      sanitized.push({ id: entryId(index, entry.text), role: entry.role, text: entry.text });
      continue;
    }

    if (isWithheldCopy(entry.text)) {
      sanitized.push({
        id: entryId(index, entry.text),
        role: entry.role,
        text: entry.text,
        blocked: true,
      });
      continue;
    }
    if (entry.blocked === true) {
      sanitized.push({
        id: entryId(index, placeholder),
        role: entry.role,
        text: placeholder,
        blocked: true,
      });
      continue;
    }

    let turnIndex = currentTurn;
    if (turnIndex < 0) {
      turnIndex = findTurn(cursor, (turn) =>
        turn.assistantTexts.some((candidate) => textsMatch(entry.text, candidate)),
      );
    }
    if (turnIndex < 0) {
      sanitized.push({
        id: entryId(index, placeholder),
        role: entry.role,
        text: placeholder,
        blocked: true,
      });
      continue;
    }
    const turn = turns[turnIndex]!;
    currentTurn = turnIndex;
    cursor = Math.max(cursor, turnIndex);
    const blocked = agentEvidenceHasBlock({
      outputs: turn.outputs,
      answerText: entry.text,
      question: turn.userText,
    });
    sanitized.push(
      blocked
        ? { id: entryId(index, placeholder), role: entry.role, text: placeholder, blocked: true }
        : { id: entryId(index, entry.text), role: entry.role, text: entry.text, blocked: false },
    );
  }
  return sanitized;
}

/**
 * Withholds every assistant entry that carries no server verdict. Used for
 * legacy snapshots when the source session can no longer be replayed: the
 * page still renders, but unverifiable answers never ship.
 */
function withholdUnverifiedEntries(
  entries: readonly AgentShareTranscriptEntry[],
): AgentShareTranscriptEntry[] {
  const placeholder = answerWithheldCopy("en");
  return entries.map((entry) => {
    if (entry.role !== "assistant") return { id: entry.id, role: entry.role, text: entry.text };
    if (isWithheldCopy(entry.text)) return { ...entry, blocked: true };
    return { id: entry.id, role: entry.role, text: placeholder, blocked: true };
  });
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
  readonly locale?: string;
  readonly signal?: AbortSignal;
}): Promise<AgentShareCreateResult> {
  const normalized = normalizeShareTranscript(input.transcript);
  if (!normalized) return { ok: false, code: "invalid_transcript" };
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

  // Server-side sanitization: ownership is proven above, so the replay is
  // fetched only for a session the caller owns. When the replay is
  // unavailable the share is refused rather than storing unverified text.
  const turns = await fetchEveSessionTurns(
    input.eveSessionId,
    input.signal ? { signal: input.signal } : {},
  );
  if (!turns) return { ok: false, code: "sanitization_unavailable" };
  const transcript = sanitizeShareTranscript(normalized, turns, input.locale ?? "en");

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
  return value.map((entry) => ({
    id: entry.id,
    role: entry.role,
    text: entry.text,
    ...(entry.role === "assistant" && typeof entry.blocked === "boolean"
      ? { blocked: entry.blocked }
      : {}),
  }));
}

/**
 * The transcript a public reader may see.
 *
 * Snapshots written by the sanitizing create path carry a boolean verdict on
 * every assistant entry and are served as stored (a flagged entry's text is
 * still forced to the placeholder, in case a row was ever written loosely).
 * Legacy snapshots have no verdict: they are re-derived here from the source
 * session while it still replays, and withheld fail-closed when it does not,
 * so raw blocked text from a pre-sanitization share never reaches a reader.
 */
async function publicTranscript(
  stored: readonly ConversationShareEntry[],
  eveSessionId: string,
): Promise<AgentShareTranscriptEntry[]> {
  const entries = toTranscript(stored);
  const isLegacy = entries.some(
    (entry) => entry.role === "assistant" && typeof entry.blocked !== "boolean",
  );
  if (!isLegacy) {
    const placeholder = answerWithheldCopy("en");
    return entries.map((entry) =>
      entry.role === "assistant" && entry.blocked === true && !isWithheldCopy(entry.text)
        ? { ...entry, text: placeholder }
        : entry,
    );
  }
  const turns = await fetchEveSessionTurns(eveSessionId, {
    timeoutMs: VIEW_STREAM_TIMEOUT_MS,
  }).catch(() => null);
  return turns ? sanitizeShareTranscript(entries, turns, "en") : withholdUnverifiedEntries(entries);
}

/** The public snapshot, or null when the token is unknown or revoked. */
export async function getAgentConversationShare(token: string): Promise<AgentShareView | null> {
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
        transcript: await publicTranscript(row.transcript, row.eveSessionId),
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
