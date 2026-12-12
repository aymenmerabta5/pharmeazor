import { createRequestApplicationForRequest } from "@repo/services/application";

/**
 * The public plan catalog (mobile bridge).
 *
 * The web pricing page reads the catalog server-side; the mobile app has
 * no server render and the only authenticated snapshot hides prices from
 * signed-out visitors. This route returns the same catalog rows the
 * pricing page sells from, so a signed-out phone visitor sees the same
 * prices the checkout would charge. No account data is involved.
 */

const PUBLIC_CACHE = {
  "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
} as const;

export async function GET(request: Request): Promise<Response> {
  try {
    const application = await createRequestApplicationForRequest(new Headers(request.headers));
    const catalog = await application.billing.plans();
    return Response.json({ plans: catalog.plans }, { headers: PUBLIC_CACHE });
  } catch {
    return Response.json(
      { error: "Unable to load the plan catalog" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
