import {
  extractAnswerLinks,
  parseAuthorityOverlaps,
  parseReasoningResponse,
  type RetrievalWireOverlap,
} from "@repo/contracts";
import type { SurfaceMessageKey } from "@/lib/translations";
import { answerWithheldCopy } from "./answer-withheld-copy";
import { evidenceHasBlock, messageEvidence } from "./evidence";

/** The part fields this surface reads. Eve's parts carry more; unknown fields are ignored. */
export interface AgentMessagePartLike {
  readonly type: string;
  readonly text?: string;
  readonly id?: string;
  readonly state?: string;
  readonly stepIndex?: number;
  readonly callId?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly label?: string;
  readonly hidden?: boolean;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly error?: { readonly message?: string; readonly hint?: string } | string;
  readonly filename?: string;
  readonly mediaType?: string;
  readonly size?: number;
  readonly url?: string;
}

export interface AgentMessageLike {
  readonly id: string;
  readonly role: string;
  readonly parts: readonly AgentMessagePartLike[];
  readonly metadata?: {
    readonly status?: string;
    readonly turnId?: string;
  };
}

export interface AgentSuggestionDefinition {
  readonly id: string;
  readonly labelKey: SurfaceMessageKey<"agent">;
  readonly questionKey: SurfaceMessageKey<"agent">;
}

/** The four starting points the assistant offers on an empty conversation. */
export const AGENT_SUGGESTIONS = [
  {
    id: "interactions",
    labelKey: "interactionsLabel",
    questionKey: "interactionsQuestion",
  },
  {
    id: "equivalents",
    labelKey: "equivalentsLabel",
    questionKey: "equivalentsQuestion",
  },
  {
    id: "dosage",
    labelKey: "dosageLabel",
    questionKey: "dosageQuestion",
  },
  {
    id: "safety",
    labelKey: "safetyLabel",
    questionKey: "safetyQuestion",
  },
] as const satisfies readonly AgentSuggestionDefinition[];

export interface AgentAccountIdentity {
  readonly name?: string | null;
  readonly email?: string | null;
}

/** One saved conversation, keyed by its durable Eve session id. */
export interface AgentConversationSummary {
  readonly id: string;
  readonly title: string | null;
  readonly updatedAt: string;
}

/** One text-only entry in a conversation someone chose to share. */
export interface AgentShareTranscriptEntry {
  readonly role: "user" | "assistant";
  readonly text: string;
}

/** A public snapshot link owned by the signed-in account. */
export interface AgentShareSummary {
  readonly id: string;
  readonly token: string;
  readonly url: string;
  readonly title: string;
  readonly eveSessionId: string;
  readonly createdAt: string;
}

const SHARE_MAX_ENTRIES = 60;
const SHARE_MAX_ENTRY_CHARS = 8_000;
const SHARE_MAX_TOTAL_CHARS = 100_000;

/**
 * The projection a share stores: text a reader already sees, nothing else.
 *
 * Tool payloads, attachments, reasoning traces, and file URLs stay in the
 * private transcript. The newest exchange wins when a conversation is longer
 * than the server-side cap, because that is the context a fork needs.
 *
 * A blocked assistant answer is withheld in the chat UI, so it is withheld
 * here too: the evidence is derived exactly as the chat derives it, and a
 * blocked entry carries the withheld placeholder instead of the raw answer
 * text, which a public reader (or a forked copy) must never see.
 */
export function shareTranscript(
  messages: readonly AgentMessageLike[],
  locale = "en",
): AgentShareTranscriptEntry[] {
  const { texts } = conversationDisplayText(messages);
  const entries: AgentShareTranscriptEntry[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (message.metadata?.status === "streaming") continue;
    const raw = message.role === "assistant" ? (texts.get(message.id) ?? "") : messageText(message);
    const text = raw.trim();
    if (!text) continue;
    const blocked =
      message.role === "assistant" && evidenceHasBlock(messageEvidence(messages, message.id, text));
    entries.push({
      role: message.role,
      text: blocked
        ? answerWithheldCopy(locale)
        : text.length > SHARE_MAX_ENTRY_CHARS
          ? `${text.slice(0, SHARE_MAX_ENTRY_CHARS - 1).trimEnd()}…`
          : text,
    });
  }
  const recent = entries.slice(-SHARE_MAX_ENTRIES);
  let total = recent.reduce((sum, entry) => sum + entry.text.length, 0);
  while (recent.length > 1 && total > SHARE_MAX_TOTAL_CHARS) {
    total -= recent[0]?.text.length ?? 0;
    recent.shift();
  }
  return recent;
}

export interface AgentConversationGroups {
  readonly today: AgentConversationSummary[];
  readonly earlier: AgentConversationSummary[];
}

const FALLBACK_TITLE_LENGTH = 64;

/** A usable label before the model title lands, or when it cannot be generated. */
export function fallbackConversationTitle(
  prompt: string,
  maxLength = FALLBACK_TITLE_LENGTH,
): string {
  const text = prompt.replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/** Split the newest-first history the way the sidebar renders it. */
export function groupAgentConversations(
  conversations: readonly AgentConversationSummary[],
  now = Date.now(),
): AgentConversationGroups {
  const today = new Date(now);
  const groups: AgentConversationGroups = { today: [], earlier: [] };
  for (const conversation of conversations) {
    const updated = new Date(conversation.updatedAt);
    const sameDay =
      Number.isFinite(updated.getTime()) &&
      updated.getFullYear() === today.getFullYear() &&
      updated.getMonth() === today.getMonth() &&
      updated.getDate() === today.getDate();
    (sameDay ? groups.today : groups.earlier).push(conversation);
  }
  return groups;
}

/** Two-letter initials for the account avatar, with a brand fallback. */
export function accountInitials(user: AgentAccountIdentity | null | undefined): string {
  const name = user?.name?.trim();
  if (name) {
    const parts = name.split(/\s+/);
    if (parts.length >= 2) {
      const first = parts[0]?.[0] ?? "";
      const last = parts[parts.length - 1]?.[0] ?? "";
      return (first + last).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }
  const email = user?.email?.trim();
  return email ? email.slice(0, 2).toUpperCase() : "PH";
}

const PLAN_TIER_NAMES: Readonly<Record<string, string>> = {
  basic: "Basic",
  standard: "Standard",
  pro: "Pro",
};

/**
 * The roles the server sponsors.
 *
 * Feature presentation may not import the auth package, so this mirrors
 * `isAdminRole` from `@repo/auth/roles`. The server remains the authority: the
 * badge only reflects a decision the admission layer already made.
 */
const ADMIN_ROLES: readonly string[] = ["admin", "superAdmin"];

export function isAdminAccount(role: string | null | undefined): boolean {
  return role !== null && role !== undefined && ADMIN_ROLES.includes(role);
}

/** The tier behind a plan id, whether it is billed monthly or yearly. */
export function planTierOf(planId: string | null | undefined): "basic" | "standard" | "pro" | null {
  const value = planId?.trim();
  if (!value) return null;
  const tier = value.endsWith("-yearly") ? value.slice(0, -"-yearly".length) : value;
  return tier === "basic" || tier === "standard" || tier === "pro" ? tier : null;
}

/** Turn a stored plan id into the short product name shown in the badge. */
export function planDisplayName(planId: string | null | undefined): string | null {
  const value = planId?.trim();
  if (!value) return null;
  const tier = planTierOf(value);
  if (tier) return PLAN_TIER_NAMES[tier] ?? null;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** A subscription is live while its paid period has not run out. */
export function isLiveAgentSubscription(
  subscription: { status: string; currentPeriodEnd?: string | null },
  now = Date.now(),
): boolean {
  if (
    subscription.status !== "active" &&
    subscription.status !== "trialing" &&
    subscription.status !== "on_trial"
  )
    return false;
  const end = subscription.currentPeriodEnd ? Date.parse(subscription.currentPeriodEnd) : NaN;
  return Number.isFinite(end) && end > now;
}

// Keep this name in sync with `apps/harness/agent/tools/reason_with_verified_evidence.ts`.
const REASONING_TOOL_NAME = "reason_with_verified_evidence";

function reasoningOutput(value: unknown): Record<string, unknown> | null {
  const direct = asRecord(value);
  if (direct) return direct;
  if (typeof value !== "string") return null;
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return null;
  }
}

function validatedReasoningText(message: AgentMessageLike): string | null {
  for (const part of message.parts) {
    if (part.type !== "tool" || part.name !== REASONING_TOOL_NAME) continue;
    if (part.state !== "completed") continue;
    const output = reasoningOutput(part.output);
    if (!output) continue;
    let validated;
    try {
      validated = parseReasoningResponse(output);
    } catch {
      continue;
    }
    const answer = validated.answer.trim();
    const explanation = validated.explanation.trim();
    if (!answer) continue;
    const limitations = validated.limitations;
    const sourceUrls = validated.sourceUrls;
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
      ...limitations,
      ...sourceUrls,
      ...conflictLines,
      ...citationLines,
      ...truncatedLines,
    ]
      .filter((entry, index, all) => entry && all.indexOf(entry) === index)
      .join("\n\n");
  }
  return null;
}

function hasReasoningCall(message: AgentMessageLike): boolean {
  return message.parts.some((part) => part.type === "tool" && part.name === REASONING_TOOL_NAME);
}

/**
 * The validated text for one Eve turn, or null when the turn never used the
 * reasoning tool. Eve can split a turn across several assistant messages, so
 * the caller must pass every message with the same `metadata.turnId`.
 */
export function reasoningTurnText(messages: readonly AgentMessageLike[]): string | null {
  if (!messages.some(hasReasoningCall)) return null;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const text = validatedReasoningText(message);
    if (text) return text;
  }
  return "";
}

export interface AgentConversationDisplay {
  readonly texts: ReadonlyMap<string, string>;
  readonly lastAssistantId: string | null;
  readonly streamingTrace: boolean;
  readonly reasoningTurnIds: ReadonlySet<string>;
}

/**
 * Resolve every assistant message's display text for the transcript.
 *
 * Turns are grouped by Eve's `metadata.turnId` so a turn split across several
 * messages still renders only its one validated reasoning answer.
 */
export function conversationDisplayText(
  messages: readonly AgentMessageLike[],
): AgentConversationDisplay {
  // Index the assistant messages by turn once. Checking a turn by filtering or
  // slicing the whole transcript inside the loop made this projection O(n^2)
  // on every streamed token.
  const assistantByTurn = new Map<string, AgentMessageLike[]>();
  const lastAssistantByTurn = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const turnId = message.metadata?.turnId;
    if (!turnId) continue;
    const group = assistantByTurn.get(turnId);
    if (group) group.push(message);
    else assistantByTurn.set(turnId, [message]);
    lastAssistantByTurn.set(turnId, message.id);
  }
  const reasoningTurns = new Map<string, string>();
  for (const [turnId, turnMessages] of assistantByTurn) {
    const turnText = reasoningTurnText(turnMessages);
    if (turnText !== null) reasoningTurns.set(turnId, turnText);
  }
  const texts = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const turnId = message.metadata?.turnId;
    if (turnId && reasoningTurns.has(turnId)) {
      const laterAssistantInTurn = lastAssistantByTurn.get(turnId) !== message.id;
      texts.set(message.id, laterAssistantInTurn ? "" : (reasoningTurns.get(turnId) ?? ""));
    } else {
      texts.set(message.id, messageText(message));
    }
  }
  let lastAssistantId: string | null = null;
  let streamingTrace = false;
  for (const message of messages) {
    if (message.role === "assistant" && texts.get(message.id)) lastAssistantId = message.id;
    if (message.metadata?.status === "streaming" && messageTrace(message).length > 0) {
      streamingTrace = true;
    }
  }
  return {
    texts,
    lastAssistantId,
    streamingTrace,
    reasoningTurnIds: new Set(reasoningTurns.keys()),
  };
}

/**
 * The text a reader may see.
 *
 * A turn that used the verified graph reasoning tool is rendered only from the
 * tool's `validated: true` output. The model's own streamed prose is withheld:
 * while the tool runs there is no validated text yet, and a failed or invalid
 * call leaves the trace visible without exposing unvalidated answer text.
 */
export function messageText(message: AgentMessageLike): string {
  if (message.role === "assistant" && hasReasoningCall(message)) {
    return validatedReasoningText(message) ?? "";
  }
  return message.parts
    .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
    .join("\n")
    .trim();
}

/** A file a person attached to their message, as Eve's projection reports it. */
export interface AgentMessageAttachment {
  readonly id: string;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number | null;
}

export function messageAttachments(message: AgentMessageLike): AgentMessageAttachment[] {
  return message.parts.flatMap((part, index) =>
    part.type === "file"
      ? [
          {
            id: part.id ?? `file:${index}`,
            name: part.filename?.trim() ?? "",
            mediaType: part.mediaType ?? "application/octet-stream",
            size: typeof part.size === "number" ? part.size : null,
          },
        ]
      : [],
  );
}

/** What a call invokes. Eve's own task controls are filtered out of the trace. */
export type AgentCallKind = "tool" | "agent" | "skill";

/** Where a call stands, from Eve's call projection. */
export type AgentCallState =
  | "streaming"
  | "requested"
  | "approval"
  | "running"
  | "blocked"
  | "completed"
  | "failed"
  | "rejected"
  | "cancelled";

export type AgentCallCountNoun = "passage" | "row" | "result" | "relation";

/**
 * A fact about a call the trace can state without interpreting it: what was
 * asked, or how many results came back.
 */
export type AgentCallDetail =
  | { readonly kind: "query"; readonly text: string }
  | { readonly kind: "count"; readonly noun: AgentCallCountNoun; readonly value: number }
  | {
      readonly kind: "status";
      readonly label: "graph" | "rerank" | "verdict";
      readonly value: string;
    }
  | { readonly kind: "duration"; readonly ms: number };

export interface AgentTraceReasoning {
  readonly type: "reasoning";
  readonly id: string;
  readonly text: string;
  readonly streaming: boolean;
}

export interface AgentTraceCall {
  readonly type: "call";
  readonly id: string;
  readonly kind: AgentCallKind;
  readonly name: string;
  readonly label: string;
  readonly state: AgentCallState;
  readonly details: readonly AgentCallDetail[];
  readonly error: string | null;
}

/** One step of a turn, in the order the model and the harness produced it. */
export type AgentTraceEntry = AgentTraceReasoning | AgentTraceCall;

const CALL_KINDS: readonly string[] = ["tool", "agent", "skill"];
const CALL_STATES: readonly string[] = [
  "streaming",
  "requested",
  "approval",
  "running",
  "blocked",
  "completed",
  "failed",
  "rejected",
  "cancelled",
];
const TRACE_QUERY_LENGTH = 88;
const COUNTED_OUTPUTS: readonly { readonly key: string; readonly noun: AgentCallCountNoun }[] = [
  { key: "chunks", noun: "passage" },
  { key: "passages", noun: "passage" },
  { key: "products", noun: "row" },
  { key: "rows", noun: "row" },
  { key: "results", noun: "result" },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function shorten(value: string, maxLength: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

function humaniseCallName(name: string | undefined): string {
  const value = name?.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function callKind(value: string | undefined): AgentCallKind {
  return value && CALL_KINDS.includes(value) ? (value as AgentCallKind) : "tool";
}

function callState(value: string | undefined): AgentCallState {
  return value && CALL_STATES.includes(value) ? (value as AgentCallState) : "requested";
}

function errorText(error: AgentMessagePartLike["error"]): string | null {
  if (!error) return null;
  if (typeof error === "string") return error.trim() || null;
  return error.message?.trim() || error.hint?.trim() || null;
}

/** What the call asked and how much it returned, read from its own input and output. */
function callDetails(part: AgentMessagePartLike): AgentCallDetail[] {
  const details: AgentCallDetail[] = [];
  const input = asRecord(part.input);
  const query = typeof input?.query === "string" ? shorten(input.query, TRACE_QUERY_LENGTH) : "";
  if (query) details.push({ kind: "query", text: query });

  const output = asRecord(part.output);
  if (!output) return details;
  for (const counted of COUNTED_OUTPUTS) {
    const value = output[counted.key];
    if (!Array.isArray(value) || value.length === 0) continue;
    // A register lookup reports how many rows matched even when it returns a page.
    const total = output.total;
    const count =
      typeof total === "number" && Number.isFinite(total) && total > value.length
        ? total
        : value.length;
    details.push({ kind: "count", noun: counted.noun, value: count });
    break;
  }
  // A retrieval call also reports the cross-source overlaps it measured. They
  // are relations the reader can open in the sources panel, so the trace names
  // them instead of hiding them behind the passage count.
  const overlaps = output.authorityOverlaps;
  if (Array.isArray(overlaps) && overlaps.length > 0) {
    details.push({ kind: "count", noun: "relation", value: overlaps.length });
  }
  // The retrieval diagnostics are the trace's evidence that each stage ran:
  // the optional graph arm, the reranker, and the wall time of the pipeline.
  const diagnostics = asRecord(output.diagnostics);
  if (diagnostics) {
    const graph = diagnostics.graph;
    if (typeof graph === "string" && graph.trim()) {
      details.push({ kind: "status", label: "graph", value: graph.trim() });
    }
    const rerank = diagnostics.rerank;
    if (typeof rerank === "string" && rerank.trim()) {
      details.push({ kind: "status", label: "rerank", value: rerank.trim() });
    }
    const elapsedMs = diagnostics.elapsedMs;
    if (typeof elapsedMs === "number" && Number.isFinite(elapsedMs) && elapsedMs >= 0) {
      details.push({ kind: "duration", ms: Math.round(elapsedMs) });
    }
  }
  // The reasoning tool returns a validated verdict; the trace states it rather
  // than leaving the reader to open the answer for the final decision.
  const verdict = output.verdict;
  if (typeof verdict === "string" && verdict.trim()) {
    details.push({ kind: "status", label: "verdict", value: verdict.trim() });
  }
  return details;
}

export function isRunningCall(state: AgentCallState): boolean {
  return (
    state === "streaming" || state === "requested" || state === "approval" || state === "running"
  );
}

export function isStoppedCall(state: AgentCallState): boolean {
  return state === "failed" || state === "blocked" || state === "rejected" || state === "cancelled";
}

interface PositionedTraceEntry {
  readonly entry: AgentTraceEntry;
  readonly step: number;
  readonly order: number;
}

/** A reasoning block is the thought that produced the calls in its step. */
function traceRank(entry: AgentTraceEntry): number {
  return entry.type === "reasoning" ? 0 : 1;
}

function traceStep(part: AgentMessagePartLike): number {
  return typeof part.stepIndex === "number" && Number.isFinite(part.stepIndex) ? part.stepIndex : 0;
}

/**
 * The reasoning and calls a turn produced, in order.
 *
 * Eve already decides which calls a reader should see: task controls and calls
 * whose tool set `label: false` stay out, because they describe bookkeeping
 * rather than work on the answer.
 *
 * Parts arrive ordered by when Eve finished projecting them, which is not
 * always when the model produced them: a provider can stream its reasoning
 * while the tool call it motivates is already requested, so the reasoning
 * completes after the call. `stepIndex` groups the parts of one model run, and
 * the reasoning in a run always comes before the calls it produced, so the
 * trace is sorted by step and then puts reasoning first. The original order
 * breaks ties inside a step, keeping parallel calls in the order requested.
 */
export function messageTrace(message: AgentMessageLike): AgentTraceEntry[] {
  const positioned: PositionedTraceEntry[] = [];
  for (const part of message.parts) {
    if (part.type === "reasoning") {
      const text = part.text?.trim();
      if (!text) continue;
      positioned.push({
        entry: {
          type: "reasoning",
          id: part.id ?? `reasoning:${positioned.length}`,
          text,
          streaming: part.state === "streaming",
        },
        step: traceStep(part),
        order: positioned.length,
      });
      continue;
    }
    if (part.type !== "tool" || part.hidden === true || part.kind === "control") continue;
    positioned.push({
      entry: {
        type: "call",
        id: part.callId ?? `call:${positioned.length}`,
        kind: callKind(part.kind),
        name: part.name?.trim() ?? "",
        label: part.label?.trim() || humaniseCallName(part.name),
        state: callState(part.state),
        details: callDetails(part),
        error: errorText(part.error),
      },
      step: traceStep(part),
      order: positioned.length,
    });
  }
  const entries = positioned
    .sort(
      (left, right) =>
        left.step - right.step ||
        traceRank(left.entry) - traceRank(right.entry) ||
        left.order - right.order,
    )
    .map((candidate) => candidate.entry);
  return entries.some((entry) => entry.type === "call" && entry.name === REASONING_TOOL_NAME)
    ? entries.filter((entry) => entry.type !== "reasoning")
    : entries;
}

/**
 * Authority overlaps reported by a turn's retrieval calls.
 *
 * Two passages on the same medicine and section at different authority levels
 * are a disagreement the reader must see, never something to resolve
 * silently. Read from tool output, never inferred from the answer text.
 */
export function messageAuthorityOverlaps(message: AgentMessageLike): RetrievalWireOverlap[] {
  const found = new Map<string, RetrievalWireOverlap>();
  for (const part of message.parts) {
    if (part.type !== "tool") continue;
    const output = asRecord(part.output);
    if (!output) continue;
    for (const overlap of parseAuthorityOverlaps(output.authorityOverlaps)) {
      const key = [
        overlap.preferredChunkId ?? overlap.tiedChunkIds.join("|"),
        [...overlap.sectionCodes].sort().join(","),
        overlap.entries
          .map((entry) => entry.chunkId)
          .sort()
          .join("|"),
      ].join(":");
      if (!found.has(key)) found.set(key, overlap);
    }
  }
  return [...found.values()];
}

/** The call the turn is waiting on right now, if any. */
export function runningTraceCall(entries: readonly AgentTraceEntry[]): AgentTraceCall | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type === "call" && isRunningCall(entry.state)) return entry;
  }
  return null;
}

/** The reasoning block still arriving at the end of the trace, if any. */
export function trailingReasoning(entries: readonly AgentTraceEntry[]): AgentTraceReasoning | null {
  const last = entries[entries.length - 1];
  return last?.type === "reasoning" && last.streaming ? last : null;
}

export interface AgentSource {
  readonly key: string;
  readonly label: string;
  readonly url: string;
  readonly host: string;
}

const markdownLinkPattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
const bareUrlPattern = /https?:\/\/[^\s<>()"']+/g;

/** Extract the links an answer cites, without inventing provenance. */
export function extractSources(text: string): AgentSource[] {
  return extractAnswerLinks(text).map((link) => ({
    key: link.url,
    label: link.label,
    url: link.url,
    host: link.host,
  }));
}

/** Hide raw Markdown links and bare URLs; the source list carries those links. */
export function answerDisplayText(text: string): string {
  return text
    .replace(markdownLinkPattern, "$1")
    .replace(bareUrlPattern, "")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/`+([^`\n]+)`+/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function userMessages(messages: readonly AgentMessageLike[]): AgentMessageLike[] {
  return messages.filter((message) => message.role === "user");
}

export function lastUserText(messages: readonly AgentMessageLike[]): string | null {
  const users = userMessages(messages);
  const text = users.length > 0 ? messageText(users[users.length - 1]!) : "";
  return text || null;
}

/**
 * The localized message for an Eve transport error.
 *
 * Eve errors carry a stable snake_case `code` and an HTTP `status`. The raw
 * message is transport detail, so the alert explains the known cases and keeps
 * the text behind a disclosure instead of putting it in front of the reader.
 */
export function agentErrorMessageKey(error: unknown): SurfaceMessageKey<"agent"> {
  const record = asRecord(error);
  const code = typeof record?.code === "string" ? record.code : null;
  const status = typeof record?.status === "number" ? record.status : null;
  if (code === "eve_quota_exceeded") return "sharedConversationQuota";
  if (code === "eve_rate_limited" || code === "eve_concurrency_limited") {
    return "sharedConversationRate";
  }
  if (code === "eve_entitlement_required" || code === "eve_entitlement_unsupported") {
    return "sharedConversationPlan";
  }
  if (status === 402 || status === 501) return "sharedConversationPlan";
  if (status === 429) return "sharedConversationRate";
  if (status === 401 || code === "unauthorized" || code === "session_expired") {
    return "signInTitle";
  }
  return "requestError";
}

/** The first user question, shortened for the conversation history entry. */
export function conversationTitle(
  messages: readonly AgentMessageLike[],
  maxLength = 64,
): string | null {
  const question = messages.find((message) => message.role === "user");
  if (!question) return null;
  const text = messageText(question).replace(/\s+/g, " ").trim();
  if (!text) return null;
  const sentence = text.match(/^(.{1,80}?[.!?])(?:\s|$)/)?.[1] ?? text;
  return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence;
}
