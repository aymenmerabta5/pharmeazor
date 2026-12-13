import { z } from "zod";
import { logger } from "@repo/observability";
import {
  createRequestApplicationForRequest,
  RequestApplicationError,
} from "@repo/services/application";

/**
 * Buy one period of a plan with the wallet balance (mobile bridge).
 *
 * The web checkout reaches `billing.purchaseWithBalance` through a server
 * action; the mobile app has no server render, so it posts here instead.
 * Identity comes from the Better Auth cookie, and the amount is resolved
 * server-side from the catalog — the client only names the plan and a
 * replay key. The response mirrors the server action's union exactly.
 */

const NO_STORE = {
  "Cache-Control": "private, no-store",
  Pragma: "no-cache",
  Vary: "Cookie",
} as const;

const balanceInput = z.object({
  planId: z.string().min(1).max(64),
  requestKey: z
    .string()
    .min(16)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
});

export type BalancePurchaseFailure = "INSUFFICIENT_FUNDS" | "PLAN_UNAVAILABLE" | "REQUEST_FAILED";

function balanceFailureCode(error: unknown): BalancePurchaseFailure {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (code === "APPLICATION_INSUFFICIENT_FUNDS" || code === "INSUFFICIENT_FUNDS")
      return "INSUFFICIENT_FUNDS";
    if (code === "NOT_CONFIGURED" || current.message.startsWith("BILLING_PRICE_NOT_FOUND"))
      return "PLAN_UNAVAILABLE";
    current = current.cause;
  }
  return "REQUEST_FAILED";
}

function errorStatus(error: unknown): number {
  if (!(error instanceof RequestApplicationError)) return 500;
  switch (error.code) {
    case "APPLICATION_UNAUTHENTICATED":
      return 401;
    case "APPLICATION_ACCOUNT_SUSPENDED":
    case "APPLICATION_EMAIL_NOT_VERIFIED":
      return 403;
    default:
      return 500;
  }
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { failure: "REQUEST_FAILED" satisfies BalancePurchaseFailure },
      {
        status: 400,
        headers: NO_STORE,
      },
    );
  }
  const parsed = balanceInput.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { failure: "REQUEST_FAILED" satisfies BalancePurchaseFailure },
      {
        status: 400,
        headers: NO_STORE,
      },
    );
  }
  try {
    const application = await createRequestApplicationForRequest(new Headers(request.headers));
    const result = await application.billing.purchaseWithBalance({
      planId: parsed.data.planId,
      requestKey: parsed.data.requestKey,
    });
    return Response.json({ periodEnd: result.periodEnd }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof RequestApplicationError) {
      const status = errorStatus(error);
      return Response.json({ failure: balanceFailureCode(error) }, { status, headers: NO_STORE });
    }
    logger.error(
      `[billing] balance purchase failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return Response.json(
      { failure: balanceFailureCode(error) },
      { status: 500, headers: NO_STORE },
    );
  }
}
