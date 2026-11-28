import { createRequestApplicationForRequest } from "@repo/services/application";
import { RequestApplicationError } from "@repo/services/application";

/**
 * The signed-in account's own assistant quota.
 *
 * The web settings page reads the application facade on the server; this route
 * exists for the mobile app, which has no server render. Identity comes from the
 * Better Auth cookie, never from a query parameter, and the response is never
 * cached because the windows move with every model call.
 */

const NO_STORE = {
  "Cache-Control": "private, no-store",
  Pragma: "no-cache",
  Vary: "Cookie",
} as const;

function errorStatus(error: unknown): number {
  if (!(error instanceof RequestApplicationError)) return 500;
  switch (error.code) {
    case "APPLICATION_UNAUTHENTICATED":
      return 401;
    case "APPLICATION_ACCOUNT_SUSPENDED":
    case "APPLICATION_EMAIL_NOT_VERIFIED":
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
    const quota = await application.agent.quota();
    return Response.json(quota, { headers: NO_STORE });
  } catch (error) {
    const status = errorStatus(error);
    return Response.json(
      { error: status === 403 ? "Account access required" : "Unable to load the quota" },
      { status, headers: NO_STORE },
    );
  }
}
