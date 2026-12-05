export type ShareForkFailure =
  | "auth"
  | "awaiting_verification"
  | "plan"
  | "quota"
  | "rate"
  | "missing"
  | "unavailable"
  | "failed";

export type ShareForkResult =
  | { readonly ok: true; readonly sessionId: string }
  | { readonly ok: false; readonly reason: ShareForkFailure };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
 * Starts the visitor's private copy.
 *
 * The request carries only the visitor's first message. The server rebuilds the
 * prior conversation from the stored snapshot and owns admission, ownership,
 * and the new session title.
 */
export async function forkSharedConversation(input: {
  readonly token: string;
  readonly message: string;
  readonly signal?: AbortSignal;
}): Promise<ShareForkResult> {
  let response: Response;
  try {
    response = await fetch(`/api/agent/shares/${encodeURIComponent(input.token)}/fork`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: input.message }),
      signal: input.signal,
      cache: "no-store",
    });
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
    const code = isObject(body) && typeof body.code === "string" ? body.code : null;
    return { ok: false, reason: failureFor(response.status, code) };
  }
  const sessionId = isObject(body) && typeof body.sessionId === "string" ? body.sessionId : "";
  return sessionId ? { ok: true, sessionId } : { ok: false, reason: "failed" };
}
