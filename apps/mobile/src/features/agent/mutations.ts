import { Platform } from "react-native";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import { eveClient, type EveInvokeOptions, type EveSessionCursor } from "@/lib/eve-client";
import type { AgentShareSummary, AgentShareTranscriptEntry } from "./model";

export function invokeAgent(
  message: string,
  session: EveSessionCursor | null,
  options: EveInvokeOptions,
) {
  return eveClient.invoke(message, session, options);
}
export type { EveSessionCursor } from "@/lib/eve-client";

/** A failed share request, carrying the server's code and status. */
export class AgentShareRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = "AgentShareRequestError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

async function shareError(response: Response): Promise<AgentShareRequestError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* A proxy or transport failure has no JSON body. */
  }
  const code = isObject(body) && typeof body.code === "string" ? body.code : "share_failed";
  return new AgentShareRequestError(code, response.status);
}

/**
 * Headers for the share route.
 *
 * Native fetch has no browser origin, so the device asserts the configured
 * application origin exactly like the Eve transport does. The route applies the
 * same trusted-origin boundary to both clients.
 */
async function shareHeaders(json: boolean): Promise<Record<string, string>> {
  const headers = await mobileRouteHeaders();
  if (Platform.OS !== "web") {
    headers.Origin = resolveMobileApiBaseUrl();
    headers["Sec-Fetch-Site"] = "same-origin";
  }
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}

/** The public link a reader can open in a browser. */
export function absoluteShareUrl(share: AgentShareSummary): string {
  try {
    return new URL(
      share.url || `/share/${encodeURIComponent(share.token)}`,
      resolveMobileApiBaseUrl(),
    ).toString();
  } catch {
    return `${resolveMobileApiBaseUrl()}/share/${encodeURIComponent(share.token)}`;
  }
}

/** Stores a read-only snapshot and returns the link the owner can share. */
export async function createAgentConversationShare(input: {
  readonly eveSessionId: string;
  readonly transcript: readonly AgentShareTranscriptEntry[];
  readonly signal?: AbortSignal;
}): Promise<AgentShareSummary> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/shares`, {
    method: "POST",
    headers: await shareHeaders(true),
    body: JSON.stringify({
      eveSessionId: input.eveSessionId,
      transcript: input.transcript,
    }),
    credentials: "include",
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
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/shares`, {
    headers: await shareHeaders(false),
    credentials: "include",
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
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/shares?id=${encodeURIComponent(shareId)}`,
    {
      method: "DELETE",
      headers: await shareHeaders(false),
      credentials: "include",
      signal,
      cache: "no-store",
    },
  );
  if (!response.ok) throw await shareError(response);
}

/** Revokes every link the owner has. Returns how many were removed. */
export async function revokeAllAgentConversationShares(signal?: AbortSignal): Promise<number> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/shares?all=true`, {
    method: "DELETE",
    headers: await shareHeaders(false),
    credentials: "include",
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  return isObject(body) && typeof body.deleted === "number" ? body.deleted : 0;
}
