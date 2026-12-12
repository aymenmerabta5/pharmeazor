import { Platform } from "react-native";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import type { ShareForkFailure } from "./model";

export type { ShareForkFailure } from "./model";

export type ShareForkResult =
  | { readonly ok: true; readonly sessionId: string }
  | { readonly ok: false; readonly reason: ShareForkFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The server's fork rejection mapped to the visitor-facing reason. Mirrors the web feature. */
function failureFor(status: number, code: string | null): ShareForkFailure {
  if (status === 401) return "auth";
  if (status === 403)
    return code === "email_verification_required" ? "awaiting_verification" : "auth";
  if (status === 402 || status === 501) return "plan";
  if (status === 429) {
    return code === "eve_rate_limited" || code === "eve_concurrency_limited" ? "rate" : "quota";
  }
  if (status === 404 || status === 410) return "missing";
  if (status >= 500) return "unavailable";
  return "failed";
}

/**
 * Headers for the fork route.
 *
 * Native fetch has no browser origin, so the device asserts the configured
 * application origin exactly like the agent share transport does. The route
 * applies the same trusted-origin boundary to both the web and native clients.
 */
async function forkHeaders(): Promise<Record<string, string>> {
  const headers = await mobileRouteHeaders();
  if (Platform.OS !== "web") {
    headers.Origin = resolveMobileApiBaseUrl();
    headers["Sec-Fetch-Site"] = "same-origin";
  }
  headers["Content-Type"] = "application/json";
  return headers;
}

/**
 * Starts the visitor's private copy of a shared conversation.
 *
 * The same route the web share page posts to: the request carries only the
 * visitor's first message, and the server rebuilds the prior conversation
 * from the stored snapshot, owns admission and ownership, claims the new
 * session and delivers that first message into it before answering.
 */
export async function forkSharedConversation(input: {
  readonly token: string;
  readonly message: string;
  readonly signal?: AbortSignal;
}): Promise<ShareForkResult> {
  let response: Response;
  try {
    response = await fetch(
      `${resolveMobileApiBaseUrl()}/api/agent/shares/${encodeURIComponent(input.token)}/fork`,
      {
        method: "POST",
        headers: await forkHeaders(),
        body: JSON.stringify({ message: input.message }),
        credentials: "include",
        signal: input.signal,
        cache: "no-store",
      },
    );
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* A proxy or transport failure has no JSON body. */
  }
  if (!response.ok) {
    const code = isRecord(body) && typeof body.code === "string" ? body.code : null;
    return { ok: false, reason: failureFor(response.status, code) };
  }
  const sessionId = isRecord(body) && typeof body.sessionId === "string" ? body.sessionId : "";
  return sessionId ? { ok: true, sessionId } : { ok: false, reason: "failed" };
}
