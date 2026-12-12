import { useQuery } from "@tanstack/react-query";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import { isWellFormedShareToken, parseSharedConversation, type SharedConversation } from "./model";

/** A share read the server rejected, with the reason it gave. */
export class SharedConversationRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = "SharedConversationRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read the public snapshot behind a share token.
 *
 * The same snapshot the web share page renders server-side, served as JSON by
 * `GET /api/agent/shares/[token]` on the configured API origin. The token is
 * the only credential: an unknown, malformed or revoked token answers 404,
 * which the screen renders as the missing state. Session headers travel like
 * every project route read, but the snapshot itself is public.
 */
export async function fetchSharedConversation(
  token: string,
  signal?: AbortSignal,
): Promise<SharedConversation> {
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/shares/${encodeURIComponent(token)}`,
    {
      headers: await mobileRouteHeaders(),
      credentials: "include",
      signal,
      cache: "no-store",
    },
  );
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* A proxy or transport failure has no JSON body. */
  }
  if (!response.ok) {
    const code = isRecord(body) && typeof body.code === "string" ? body.code : "share_unavailable";
    throw new SharedConversationRequestError(code, response.status);
  }
  const conversation = parseSharedConversation(body);
  if (!conversation) throw new SharedConversationRequestError("invalid_share_response", 502);
  return conversation;
}

/** The shared snapshot for one token; malformed tokens never reach the network. */
export function useSharedConversationQuery(token: string) {
  return useQuery({
    queryKey: ["shared-conversation", token],
    queryFn: ({ signal }) => fetchSharedConversation(token, signal),
    enabled: isWellFormedShareToken(token),
  });
}
