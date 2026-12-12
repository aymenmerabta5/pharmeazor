import "server-only";
import { randomUUID } from "node:crypto";
import { readBoundedBody } from "../internal/signed-envelope";
import { resolveAuthenticatedEveActor, type AuthenticatedEveActor } from "./actor";
import { agentAdmissionPort } from "./admission-adapter";
import { reconcileExpiredEveAdmissions } from "./admission-reconcile";
import { ensureAgentConversationFallbackTitle, type AgentConversationOwner } from "./conversations";
import { agentSessionOwnershipPort } from "./ownership-adapter";
import { configuredBrowserOrigin, hasTrustedBrowserOrigin } from "./policy";
import { answerWithheldCopy } from "@repo/contracts";
import {
  createAgentConversationShare,
  deleteAgentConversationShare,
  deleteAllAgentConversationShares,
  fetchEveSessionTurns,
  isWithheldCopy,
  listAgentConversationShares,
  resolveAgentConversationShareForFork,
  sanitizeShareTranscript,
} from "./shares";
import {
  admissionDeniedResponse,
  asOwnershipActor,
  bestEffortEnd,
  configuredInternalSecret,
  forwardedPrincipal,
  internalChannelOrigin,
  privateResponse,
  safeUpstreamOrigin,
  upstreamHeaders,
} from "./upstream";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_FORK_MESSAGE_CHARS = 8_000;

interface ShareActor {
  readonly actor: AuthenticatedEveActor;
  readonly owner: AgentConversationOwner;
}

function ownerOf(actor: AuthenticatedEveActor): AgentConversationOwner {
  return {
    organizationId: actor.organizationId,
    teamId: actor.teamId,
    userId: actor.userId,
  };
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return null;
  // Read through the byte-capped stream reader: a chunked request without a
  // Content-Length must not be buffered in full before the size check.
  const bytes = await readBoundedBody(request, MAX_BODY_BYTES);
  if (bytes === null) return null;
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  try {
    const value: unknown = JSON.parse(source);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function resolveShareActor(request: Request): Promise<ShareActor | Response> {
  const browserOrigin = configuredBrowserOrigin();
  if (!browserOrigin) {
    return privateResponse(503, "auth_not_configured", "Authentication is not configured.");
  }
  if (!hasTrustedBrowserOrigin(request, browserOrigin)) {
    return privateResponse(403, "invalid_origin", "The request origin is not trusted.");
  }
  let actor: AuthenticatedEveActor | null;
  try {
    actor = await resolveAuthenticatedEveActor(new Headers(request.headers));
  } catch {
    return privateResponse(503, "identity_unavailable", "Identity verification is unavailable.");
  }
  if (!actor) return privateResponse(401, "authentication_required", "Sign in to continue.");
  if (!actor.emailVerified) {
    return privateResponse(
      403,
      "email_verification_required",
      "Verify your email address to use Eve.",
    );
  }
  return { actor, owner: ownerOf(actor) };
}

export async function handleAgentSharesRequest(request: Request): Promise<Response> {
  const resolved = await resolveShareActor(request);
  if (resolved instanceof Response) return resolved;
  const { owner } = resolved;

  if (request.method === "GET") {
    try {
      const shares = await listAgentConversationShares(owner);
      return Response.json(
        { shares },
        { headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin" } },
      );
    } catch {
      return privateResponse(503, "shares_unavailable", "Shared links are unavailable.");
    }
  }

  if (request.method === "POST") {
    const body = await readBody(request);
    if (!body) return privateResponse(400, "invalid_json", "Expected a JSON object.");
    const eveSessionId = typeof body.eveSessionId === "string" ? body.eveSessionId : "";
    // Optional locale only selects the withheld placeholder copy; the blocked
    // verdict itself is derived server-side from the Eve session.
    const locale = typeof body.locale === "string" ? body.locale : undefined;
    try {
      const result = await createAgentConversationShare({
        owner,
        eveSessionId,
        transcript: body.transcript,
        ...(locale ? { locale } : {}),
        signal: request.signal,
      });
      if (!result.ok) {
        if (result.code === "sanitization_unavailable") {
          return privateResponse(
            503,
            "share_sanitization_unavailable",
            "Sharing is unavailable right now.",
          );
        }
        return result.code === "invalid_transcript"
          ? privateResponse(400, "invalid_transcript", "The transcript cannot be shared.")
          : privateResponse(404, "conversation_not_found", "Conversation not found.");
      }
      return Response.json(
        { share: result.share },
        { status: 201, headers: { "Cache-Control": "private, no-store" } },
      );
    } catch {
      return privateResponse(503, "shares_unavailable", "Shared links are unavailable.");
    }
  }

  if (request.method === "DELETE") {
    const params = new URL(request.url).searchParams;
    try {
      if (params.get("all") === "true") {
        return Response.json(
          { deleted: await deleteAllAgentConversationShares(owner) },
          { headers: { "Cache-Control": "private, no-store" } },
        );
      }
      const id = params.get("id") ?? "";
      const deleted = await deleteAgentConversationShare(owner, id);
      if (!deleted) return privateResponse(404, "share_not_found", "Shared link not found.");
      return Response.json({ deleted: 1 }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return privateResponse(503, "shares_unavailable", "Shared links are unavailable.");
    }
  }

  return privateResponse(405, "method_not_allowed", "Method not allowed.");
}

export function forkHistory(
  transcript: readonly {
    readonly role: "user" | "assistant";
    readonly text: string;
    readonly blocked?: boolean;
  }[],
): { id: string; role: "user" | "assistant"; text: string }[] {
  const recent: { id: string; role: "user" | "assistant"; text: string }[] = [];
  let total = 0;
  for (let index = transcript.length - 1; index >= 0; index -= 1) {
    const entry = transcript[index];
    if (!entry) continue;
    // A blocked entry is seeded as the placeholder, never its stored text:
    // a fork must never resurrect an answer the snapshot withheld.
    const text =
      entry.role === "assistant" && entry.blocked === true && !isWithheldCopy(entry.text)
        ? answerWithheldCopy("en")
        : entry.text;
    if (total + text.length > 60_000) break;
    total += text.length;
    recent.unshift({ id: "shared-" + index, role: entry.role, text });
  }
  // Eve history reads most naturally when it opens with the person's turn.
  const firstUser = recent.findIndex((entry) => entry.role === "user");
  return firstUser > 0 ? recent.slice(firstUser) : recent;
}

async function postInternal(
  path: string,
  origin: string,
  secret: string,
  body: unknown,
  signal: AbortSignal,
): Promise<{ readonly ok: boolean; readonly sessionId: string | null }> {
  try {
    const response = await fetch(new URL(path, origin), {
      method: "POST",
      headers: upstreamHeaders(secret),
      body: JSON.stringify(body),
      cache: "no-store",
      redirect: "manual",
      signal,
    });
    if (!response.ok) return { ok: false, sessionId: null };
    const value: unknown = await response.json();
    const sessionId =
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Reflect.get(value, "sessionId")
        : null;
    return {
      ok: true,
      sessionId: typeof sessionId === "string" ? sessionId : null,
    };
  } catch {
    return { ok: false, sessionId: null };
  }
}

/**
 * Starts the visitor's private copy.
 *
 * The transcript comes from the stored snapshot, never from the request. The
 * session is created without a turn, claimed for the visitor, titled, and only
 * then given the visitor's first message, so admission, ownership, and usage
 * attribution are all in place before any model work starts.
 */
export async function handleAgentShareForkRequest(
  request: Request,
  token: string,
): Promise<Response> {
  const resolved = await resolveShareActor(request);
  if (resolved instanceof Response) return resolved;
  const { actor, owner } = resolved;

  const share = await resolveAgentConversationShareForFork(token).catch(() => null);
  if (!share) return privateResponse(404, "share_not_found", "Shared conversation not found.");

  const body = await readBody(request);
  if (!body) return privateResponse(400, "invalid_json", "Expected a JSON object.");
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_FORK_MESSAGE_CHARS) {
    return privateResponse(400, "invalid_message", "Enter a message to continue.");
  }

  const browserOrigin = configuredBrowserOrigin();
  const secret = configuredInternalSecret();
  const upstreamOrigin = safeUpstreamOrigin();
  const channelOrigin = internalChannelOrigin();
  if (!browserOrigin || !secret || !upstreamOrigin || !channelOrigin) {
    return privateResponse(503, "eve_not_configured", "The Eve service is not configured.");
  }

  // Re-derive the blocked verdicts from the source session before seeding:
  // legacy snapshots carry no flag, and even flagged rows must not resurrect
  // raw text. When the source session no longer replays, the fork refuses.
  const sourceTurns = await fetchEveSessionTurns(share.eveSessionId, {
    signal: request.signal,
  }).catch(() => null);
  if (!sourceTurns) {
    return privateResponse(
      503,
      "fork_sanitization_unavailable",
      "The conversation copy is unavailable.",
    );
  }
  const sanitizedTranscript = sanitizeShareTranscript(share.transcript, sourceTurns, "en");

  const ownershipActor = asOwnershipActor(actor);
  let leaseId: string | null = null;
  try {
    await reconcileExpiredEveAdmissions({
      actor: ownershipActor,
      admission: agentAdmissionPort,
      origin: upstreamOrigin,
      secret,
    });
    const admission = await agentAdmissionPort.admit({
      actor: ownershipActor,
      operation: "create",
      requestedAt: new Date(),
    });
    if (!admission.ok) return admissionDeniedResponse(admission);
    leaseId = admission.leaseId;
  } catch {
    return privateResponse(503, "eve_admission_unavailable", "Eve admission is unavailable.");
  }

  let sessionId: string | null = null;
  let claimed = false;
  try {
    const address = "fork:" + randomUUID();
    const created = await postInternal(
      "/internal/conversation-forks",
      channelOrigin,
      secret,
      {
        address,
        history: forkHistory(sanitizedTranscript),
        principal: forwardedPrincipal(actor, browserOrigin, leaseId),
        title: share.title,
      },
      request.signal,
    );
    if (!created.ok || !created.sessionId) {
      return privateResponse(502, "fork_failed", "The conversation copy could not be created.");
    }
    sessionId = created.sessionId;

    const claim = await agentSessionOwnershipPort.claim({
      actor: ownershipActor,
      createdAt: new Date(),
      eveSessionId: sessionId,
    });
    if (claim === "conflict") {
      return privateResponse(409, "session_ownership_conflict", "The copy could not be claimed.");
    }
    claimed = true;
    await agentAdmissionPort.bindSession({
      actor: ownershipActor,
      boundAt: new Date(),
      eveSessionId: sessionId,
      leaseId,
    });
    const titled = await ensureAgentConversationFallbackTitle({
      owner,
      eveSessionId: sessionId,
      prompt: message,
    });
    if (!titled) throw new Error("The forked conversation title could not be stored.");

    const sent = await postInternal(
      "/internal/conversation-forks/" + encodeURIComponent(sessionId) + "/messages",
      channelOrigin,
      secret,
      { message, principal: forwardedPrincipal(actor, browserOrigin, leaseId) },
      request.signal,
    );
    if (!sent.ok) {
      return privateResponse(502, "fork_failed", "The first message could not be delivered.");
    }

    leaseId = null;
    return Response.json(
      { sessionId },
      { status: 201, headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return privateResponse(503, "fork_unavailable", "The conversation copy is unavailable.");
  } finally {
    if (sessionId && !claimed) {
      await bestEffortEnd(sessionId, upstreamOrigin, secret);
    }
    if (sessionId && claimed && leaseId !== null) {
      await agentSessionOwnershipPort
        .retire({ actor: ownershipActor, eveSessionId: sessionId, retiredAt: new Date() })
        .catch(() => undefined);
      await bestEffortEnd(sessionId, upstreamOrigin, secret);
    }
    if (leaseId !== null) {
      await agentAdmissionPort
        .release({ actor: ownershipActor, leaseId, releasedAt: new Date() })
        .catch(() => undefined);
    }
  }
}
