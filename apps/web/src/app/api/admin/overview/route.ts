import { ADMIN_OVERVIEW_DAYS, type AdminOverviewDays } from "@repo/contracts";
import { createRequestApplicationForRequest } from "@repo/services/application";
import { RequestApplicationError } from "@repo/services/application";

/**
 * Administrator overview for clients that do not render it on the server.
 *
 * The dashboard page reads the same application facade directly; this route
 * exists so the mobile app (and the range switcher) can refresh the snapshot
 * without duplicating the aggregation. Identity comes from the Better Auth
 * cookie on the request, never from a query parameter.
 */

const NO_STORE = {
  "Cache-Control": "private, no-store",
  Pragma: "no-cache",
  Vary: "Cookie",
} as const;

function resolveDays(value: string | null): AdminOverviewDays {
  const parsed = Number(value);
  return (ADMIN_OVERVIEW_DAYS as readonly number[]).includes(parsed)
    ? (parsed as AdminOverviewDays)
    : 30;
}

function errorStatus(error: unknown): number {
  if (!(error instanceof RequestApplicationError)) return 500;
  switch (error.code) {
    case "APPLICATION_UNAUTHENTICATED":
      return 401;
    case "APPLICATION_ACCOUNT_SUSPENDED":
    case "APPLICATION_EMAIL_NOT_VERIFIED":
    case "APPLICATION_ADMIN_REQUIRED":
      return 403;
    case "APPLICATION_RATE_LIMITED":
      return 429;
    case "APPLICATION_RATE_LIMIT_UNAVAILABLE":
      return 503;
    default:
      return 500;
  }
}

export async function GET(request: Request): Promise<Response> {
  try {
    const application = await createRequestApplicationForRequest(new Headers(request.headers));
    const days = resolveDays(new URL(request.url).searchParams.get("days"));
    const overview = await application.admin.overview({ days });
    return Response.json(overview, { headers: NO_STORE });
  } catch (error) {
    const status = errorStatus(error);
    return Response.json(
      { error: status === 403 ? "Administrator access required" : "Unable to load the overview" },
      { status, headers: NO_STORE },
    );
  }
}
