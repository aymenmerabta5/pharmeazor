import "server-only";
import { Buffer } from "node:buffer";
import { isAdminRole } from "@repo/auth/roles";
import {
  isValidEveSessionId,
  type AgentAdmissionDecision,
  type AgentSessionActor,
} from "@repo/services/harness";
import type { AgentQuotaWindow } from "@repo/contracts";
import type { AuthenticatedEveActor } from "./actor";

const PROXY_USERNAME = "ghostinit-web-proxy";

export function privateResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { ok: false, code, error: message },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        Pragma: "no-cache",
        Vary: "Cookie, Origin",
      },
    },
  );
}

export function configuredInternalSecret(): string | null {
  const value = process.env.EVE_INTERNAL_AUTH_SECRET?.trim();
  return value && value.length >= 32 && !value.startsWith("REPLACE_WITH") ? value : null;
}

export function safeUpstreamOrigin(): string | null {
  const configured =
    process.env.EVE_NEXT_PRODUCTION_ORIGIN?.trim() || process.env.BETTER_AUTH_URL?.trim();
  if (!configured) return null;
  try {
    const value = new URL(configured);
    const loopback =
      value.hostname === "localhost" ||
      value.hostname === "127.0.0.1" ||
      value.hostname === "[::1]";
    if (
      value.username ||
      value.password ||
      value.search ||
      value.hash ||
      (value.protocol !== "https:" && !(value.protocol === "http:" && loopback))
    ) {
      return null;
    }
    return value.origin;
  } catch {
    return null;
  }
}

/**
 * Origin of the Eve service that serves custom channel routes.
 *
 * Browser traffic reaches Eve through the Next.js origin, and Next rewrites
 * only the `/eve/v1/*` family there. A custom channel route is an app-root
 * path, so it is reachable only when the Eve service has its own configured
 * origin. Both supported supervisors set `EVE_NEXT_PRODUCTION_ORIGIN`; without
 * it, a root route is unavailable and the caller must fail closed rather than
 * post to the Next.js origin.
 */
export function internalChannelOrigin(): string | null {
  if (!process.env.EVE_NEXT_PRODUCTION_ORIGIN?.trim()) return null;
  return safeUpstreamOrigin();
}

export function asOwnershipActor(actor: AuthenticatedEveActor): AgentSessionActor {
  return {
    authSessionId: actor.authSessionId,
    emailVerified: actor.emailVerified,
    isAdmin: isAdminRole(actor.role),
    organizationId: actor.organizationId,
    teamId: actor.teamId,
    userId: actor.userId,
  };
}

export function forwardedPrincipal(
  actor: AuthenticatedEveActor,
  issuer: string,
  admissionLeaseId?: string,
) {
  return {
    attributes: {
      email: actor.email,
      role: actor.role,
      ...(actor.organizationId ? { organizationId: actor.organizationId } : {}),
      ...(actor.teamId ? { teamId: actor.teamId } : {}),
      ...(admissionLeaseId ? { eveAdmissionLeaseId: admissionLeaseId } : {}),
    },
    authenticator: "better-auth",
    issuer,
    principalId: actor.userId,
    principalType: "user",
  } as const;
}

export function upstreamHeaders(secret: string): Headers {
  return new Headers({
    Accept: "application/json, application/x-ndjson",
    Authorization: "Basic " + Buffer.from(PROXY_USERNAME + ":" + secret, "utf8").toString("base64"),
    "Content-Type": "application/json",
  });
}

function quotaWindowLabel(window: AgentQuotaWindow): string {
  switch (window) {
    case "fiveHours":
      return "5-hour";
    case "weekly":
      return "weekly";
    case "monthly":
      return "monthly";
  }
}

export function admissionDeniedResponse(
  decision: Exclude<AgentAdmissionDecision, { readonly ok: true }>,
): Response {
  const response =
    decision.code === "EVE_ENTITLEMENT_UNSUPPORTED"
      ? privateResponse(
          501,
          "eve_entitlement_unsupported",
          "Eve requires an application entitlement provider.",
        )
      : decision.code === "EVE_ENTITLEMENT_REQUIRED"
        ? privateResponse(402, "eve_entitlement_required", "An active plan is required to use Eve.")
        : decision.code === "EVE_QUOTA_EXCEEDED"
          ? privateResponse(
              429,
              "eve_quota_exceeded",
              decision.window
                ? `The ${quotaWindowLabel(decision.window)} assistant limit for this plan was reached.`
                : "The assistant usage limit for this plan was reached.",
            )
          : decision.code === "EVE_RATE_LIMITED"
            ? privateResponse(429, "eve_rate_limited", "Too many Eve operations were requested.")
            : privateResponse(
                429,
                "eve_concurrency_limited",
                "Another Eve operation is still active.",
              );
  if (decision.retryAfterSeconds !== undefined) {
    response.headers.set("Retry-After", String(decision.retryAfterSeconds));
  }
  return response;
}

/** Ends a session the application has not handed to a caller yet. */
export async function bestEffortEnd(
  sessionId: string,
  origin: string,
  secret: string,
): Promise<void> {
  if (!isValidEveSessionId(sessionId)) return;
  try {
    await fetch(new URL("/eve/v1/session/" + encodeURIComponent(sessionId) + "/end", origin), {
      method: "POST",
      headers: upstreamHeaders(secret),
      body: JSON.stringify({ reason: "conversation_fork_cleanup" }),
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    // The session id is never returned when cleanup fails; an operator can
    // reconcile the orphan from server-side audit logs.
  }
}
