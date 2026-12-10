import {
  parseAuthorityOverlaps,
  parseReasoningResponse,
  type AgentEvidence,
  type RetrievalWireOverlap,
} from "@repo/contracts";
import type { EveTraceEntry } from "@/lib/eve-protocol";

export type AgentCallKind = "tool" | "agent" | "skill";
export type AgentCallState = "requested" | "running" | "completed" | "failed" | "stopped";
export type AgentCallCountNoun = "passage" | "row" | "result" | "relation";

/** A fact about a call the transcript can state without interpreting it. */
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
  /** Source disagreements the call reported, if any. */
  readonly overlaps: readonly RetrievalWireOverlap[];
  readonly error: string | null;
}

/** One step of a turn, in the order the model and the harness produced it. */
export type AgentTraceStep = AgentTraceReasoning | AgentTraceCall;

export interface ChatMessage {
  readonly id: number;
  readonly role: "assistant" | "user";
  readonly text: string;
  readonly trace?: readonly AgentTraceStep[];
  /** The retrieved passages and grounding findings behind this turn. */
  readonly evidence?: AgentEvidence | null;
}
export interface AgentSuggestion {
  readonly key: string;
  readonly label: string;
  readonly question: string;
}
export type ConversationEvent =
  | { kind: "user"; id: number; text: string }
  | {
      kind: "assistant";
      id: number;
      text: string;
      trace: readonly AgentTraceStep[];
      evidence: AgentEvidence | null;
    };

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
 * Tool payloads, attachments and reasoning traces stay in the private
 * transcript. The newest exchange wins when the conversation is longer than the
 * cap, because that is the context a fork needs.
 */
export function shareTranscript(messages: readonly ChatMessage[]): AgentShareTranscriptEntry[] {
  const entries: AgentShareTranscriptEntry[] = [];
  for (const message of messages) {
    const text = message.text.trim();
    if (!text) continue;
    entries.push({
      role: message.role,
      text:
        text.length > SHARE_MAX_ENTRY_CHARS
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

const PLAN_TIER_NAMES: Readonly<Record<string, string>> = {
  basic: "Basic",
  standard: "Standard",
  pro: "Pro",
};

const COUNTED_OUTPUTS: readonly { readonly key: string; readonly noun: AgentCallCountNoun }[] = [
  { key: "chunks", noun: "passage" },
  { key: "passages", noun: "passage" },
  { key: "products", noun: "row" },
  { key: "rows", noun: "row" },
  { key: "results", noun: "result" },
];
const TRACE_QUERY_LENGTH = 88;

/** Turn a stored plan id into the short name shown beside the account. */
export function planDisplayName(planId: string | null | undefined): string | null {
  const value = planId?.trim();
  if (!value) return null;
  const tier = value.endsWith("-yearly") ? value.slice(0, -"-yearly".length) : value;
  if (PLAN_TIER_NAMES[tier]) return PLAN_TIER_NAMES[tier];
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * The entitlement that opens the assistant.
 *
 * A live subscription is the ordinary path. An administrator is sponsored by
 * the platform, matching the server admission policy, so the mobile surface
 * does not send that role to the upgrade card.
 */
export function resolveAgentEntitlement(input: {
  readonly isAdmin: boolean;
  readonly livePlanId: string | null;
}): { readonly planId: string | null; readonly subscribed: boolean } {
  if (input.livePlanId) return { planId: input.livePlanId, subscribed: true };
  return input.isAdmin
    ? { planId: "sponsored", subscribed: true }
    : { planId: null, subscribed: false };
}

export function conversationReducer(
  messages: readonly ChatMessage[],
  event: ConversationEvent,
): readonly ChatMessage[] {
  if (event.kind === "user")
    return capConversation([...messages, { id: event.id, role: "user", text: event.text }]);
  const next: ChatMessage = {
    id: event.id,
    role: "assistant",
    text: event.text,
    trace: event.trace,
    evidence: event.evidence,
  };
  // A streaming turn always updates its newest bubble, so the common path
  // replaces the last entry instead of remapping the whole transcript.
  const last = messages[messages.length - 1];
  if (last?.id === event.id) return capConversation([...messages.slice(0, -1), next]);
  const index = messages.findIndex((message) => message.id === event.id);
  if (index === -1) return capConversation([...messages, next]);
  const updated = messages.slice();
  updated[index] = next;
  return updated;
}

/**
 * The in-memory transcript cap.
 *
 * The durable conversation lives on the server; the device only keeps the
 * recent window, so a long session cannot grow memory without bound.
 */
export const MAX_CONVERSATION_MESSAGES = 200;

function capConversation(messages: readonly ChatMessage[]): readonly ChatMessage[] {
  return messages.length > MAX_CONVERSATION_MESSAGES
    ? messages.slice(messages.length - MAX_CONVERSATION_MESSAGES)
    : messages;
}

/** The most recent prompt the person sent, which a retry re-asks. */
export function lastUserText(messages: readonly ChatMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "user") continue;
    // An attachment-only prompt has no text to resend; retrying an older
    // question would ask something the person did not just ask.
    return message.text.trim() || null;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function shorten(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > TRACE_QUERY_LENGTH ? `${text.slice(0, TRACE_QUERY_LENGTH - 1)}…` : text;
}

function humaniseCallName(name: string): string {
  const value = name.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function parsedPreview(inputText: string): Record<string, unknown> | null {
  if (!inputText.trim()) return null;
  try {
    return asRecord(JSON.parse(inputText));
  } catch {
    return null;
  }
}

function queryText(entry: Extract<EveTraceEntry, { type: "call" }>): string {
  const direct = asRecord(entry.input);
  const query = typeof direct?.query === "string" ? direct.query : null;
  if (query) return shorten(query);
  const preview = parsedPreview(entry.inputText);
  return typeof preview?.query === "string" ? shorten(preview.query) : "";
}

function callDetails(entry: Extract<EveTraceEntry, { type: "call" }>): AgentCallDetail[] {
  const details: AgentCallDetail[] = [];
  const query = queryText(entry);
  if (query) details.push({ kind: "query", text: query });
  const output = asRecord(entry.output);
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

/**
 * What the turn did, ready to render.
 *
 * Eve already decides which calls a reader should see: task controls and calls
 * whose tool set `label: false` stay out, because they describe bookkeeping
 * rather than work on the answer.
 */
export function agentTrace(entries: readonly EveTraceEntry[]): AgentTraceStep[] {
  const steps: AgentTraceStep[] = [];
  for (const entry of entries) {
    if (entry.type === "reasoning") {
      steps.push({
        type: "reasoning",
        id: entry.id,
        text: entry.text,
        streaming: entry.streaming,
      });
      continue;
    }
    if (entry.hidden || entry.kind === "control") continue;
    steps.push({
      type: "call",
      id: entry.id,
      kind: entry.kind,
      name: entry.name,
      label: entry.label?.trim() || humaniseCallName(entry.name),
      state: entry.state,
      details: callDetails(entry),
      overlaps: parseAuthorityOverlaps(asRecord(entry.output)?.authorityOverlaps),
      error: entry.error?.trim() || null,
    });
  }
  return steps.some((entry) => entry.type === "call" && entry.name === REASONING_TOOL_NAME)
    ? steps.filter((entry) => entry.type !== "reasoning")
    : steps;
}

/**
 * Authority overlaps across a turn's calls.
 *
 * Mirrors the web surface: two passages on the same medicine and section at
 * different authority levels are a disagreement the reader must see. Read from
 * tool output, never inferred from the answer text.
 */
export function traceAuthorityOverlaps(trace: readonly AgentTraceStep[]): RetrievalWireOverlap[] {
  const found = new Map<string, RetrievalWireOverlap>();
  for (const step of trace) {
    if (step.type !== "call") continue;
    for (const overlap of step.overlaps) {
      const key = [
        overlap.preferredChunkId,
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

export function isRunningCall(state: AgentCallState): boolean {
  return state === "requested" || state === "running";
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

/**
 * The text a reader may see for a turn that used the verified reasoning tool.
 *
 * The tool output is the only validated graph reasoning surface. While the call
 * is running there is no validated text yet, so the transcript shows the trace
 * without the model's streamed prose. A failed call leaves the trace error and
 * no unvalidated answer text.
 */
export function agentDisplayText(entries: readonly EveTraceEntry[], fallbackText: string): string {
  const usedReasoning = entries.some(
    (entry) => entry.type === "call" && entry.name === REASONING_TOOL_NAME,
  );
  if (!usedReasoning) return fallbackText;
  for (const entry of entries) {
    if (entry.type !== "call" || entry.name !== REASONING_TOOL_NAME) continue;
    if (entry.state !== "completed") continue;
    const output = reasoningOutput(entry.output);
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
  return "";
}

export function isStoppedCall(state: AgentCallState): boolean {
  return state === "failed" || state === "stopped";
}

/** The call the turn is waiting on right now, if any. */
export function runningTraceCall(
  steps: readonly AgentTraceStep[],
): Extract<AgentTraceStep, { type: "call" }> | null {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step?.type === "call" && isRunningCall(step.state)) return step;
  }
  return null;
}

/** The reasoning block still arriving at the end of the trace, if any. */
export function trailingReasoning(
  steps: readonly AgentTraceStep[],
): Extract<AgentTraceStep, { type: "reasoning" }> | null {
  const last = steps[steps.length - 1];
  return last?.type === "reasoning" && last.streaming ? last : null;
}
