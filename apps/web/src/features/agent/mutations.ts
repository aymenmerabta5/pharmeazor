import type { MessageContent } from "eve/client";
import type { SavedAnnotationBundle } from "./annotation-persistence";
import type {
  AgentConversationSummary,
  AgentShareSummary,
  AgentShareTranscriptEntry,
} from "./model";
import type { useAgentSession } from "./queries";

// The accepted Eve delivery is an internal receipt; this feature settles it through the
// conversation view, so the mutation deliberately exposes no vendor type.
export function sendAgentPrompt(
  agent: ReturnType<typeof useAgentSession>,
  content: MessageContent,
): Promise<unknown> {
  return agent.send(content);
}

/**
 * Asks Eve to stop the turn it is running. Cancellation is cooperative: the
 * stream stays attached so the transcript still receives the stopped turn.
 */
export function cancelAgentTurn(agent: ReturnType<typeof useAgentSession>): Promise<unknown> {
  return agent.cancel();
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseConversation(value: unknown): AgentConversationSummary | null {
  if (!isObject(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  const title = typeof value.title === "string" ? value.title : null;
  const updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
  return id && updatedAt ? { id, title, updatedAt } : null;
}

/**
 * Asks the server to generate and persist the title for a freshly created
 * session. Failure is not fatal: the first prompt already labels the history.
 */
export async function requestAgentConversationTitle(input: {
  readonly eveSessionId: string;
  readonly prompt: string;
  readonly signal?: AbortSignal;
}): Promise<AgentConversationSummary | null> {
  const response = await fetch("/api/agent/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eveSessionId: input.eveSessionId, prompt: input.prompt }),
    signal: input.signal,
    cache: "no-store",
  });
  if (!response.ok) return null;
  const body: unknown = await response.json();
  return isObject(body) ? parseConversation(body.conversation) : null;
}

/** A response the share routes rejected, with the reason they gave. */
export class AgentShareRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = "AgentShareRequestError";
  }
}

function parseShare(value: unknown): AgentShareSummary | null {
  if (!isObject(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  const token = typeof value.token === "string" ? value.token : null;
  const url = typeof value.url === "string" ? value.url : null;
  const title = typeof value.title === "string" ? value.title : null;
  const eveSessionId = typeof value.eveSessionId === "string" ? value.eveSessionId : null;
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : null;
  return id && token && url !== null && title !== null && eveSessionId && createdAt
    ? { id, token, url, title, eveSessionId, createdAt }
    : null;
}

function errorCode(value: unknown): string {
  if (!isObject(value)) return "share_request_failed";
  return typeof value.code === "string" ? value.code : "share_request_failed";
}

async function shareError(response: Response): Promise<AgentShareRequestError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* A proxy or transport failure has no JSON body. */
  }
  return new AgentShareRequestError(errorCode(body), response.status);
}

/** Stores a read-only snapshot and returns the link the owner can share. */
export async function createAgentConversationShare(input: {
  readonly eveSessionId: string;
  readonly transcript: readonly AgentShareTranscriptEntry[];
  readonly signal?: AbortSignal;
}): Promise<AgentShareSummary> {
  const response = await fetch("/api/agent/shares", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eveSessionId: input.eveSessionId,
      transcript: input.transcript,
    }),
    signal: input.signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  const share = isObject(body) ? parseShare(body.share) : null;
  if (!share) throw new AgentShareRequestError("invalid_share_response", 502);
  return share;
}

/** The owner's active shared links, newest first. */
export async function listAgentConversationShares(
  signal?: AbortSignal,
): Promise<readonly AgentShareSummary[]> {
  const response = await fetch("/api/agent/shares", {
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  const source = isObject(body) ? body.shares : null;
  if (!Array.isArray(source)) throw new AgentShareRequestError("invalid_share_response", 502);
  return source.flatMap((entry) => {
    const share = parseShare(entry);
    return share ? [share] : [];
  });
}

/** Revokes one link, which stops working immediately. */
export async function revokeAgentConversationShare(
  shareId: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`/api/agent/shares?id=${encodeURIComponent(shareId)}`, {
    method: "DELETE",
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
}

/** Revokes every link the owner has. Returns how many were removed. */
export async function revokeAllAgentConversationShares(signal?: AbortSignal): Promise<number> {
  const response = await fetch("/api/agent/shares?all=true", {
    method: "DELETE",
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  return isObject(body) && typeof body.deleted === "number" ? body.deleted : 0;
}

/**
 * Persists the annotation layer of one source document for the signed-in user.
 *
 * The server derives the artifact from the chunk id, so the request names no
 * path, URL or owner. A non-OK response is a real failure and the caller must
 * report it; nothing is optimistically marked as saved.
 */
export async function saveAnnotationLayer(input: {
  readonly chunkId: string;
  readonly bundle: SavedAnnotationBundle;
}): Promise<number> {
  const response = await fetch("/api/agent/documents/annotations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`The annotation save failed with ${response.status}.`);
  const body: unknown = await response.json();
  return isObject(body) && typeof body.items === "number" ? body.items : 0;
}
