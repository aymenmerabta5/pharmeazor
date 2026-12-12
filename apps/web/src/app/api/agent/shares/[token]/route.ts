import { getAgentConversationShare } from "@repo/api/harness";

/**
 * The public snapshot behind a share link, as JSON.
 *
 * The web share page reads the same snapshot server-side; this route exists so
 * the mobile app's native share screen renders the identical read-only
 * transcript without scraping the HTML page. The token is the credential:
 * unknown, malformed and revoked tokens all answer the same 404 the fork
 * route uses, and no session or owner identity is ever included. The source
 * session id stays server-side, exactly as on the page.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  const share = await getAgentConversationShare(token).catch(() => null);
  if (!share) {
    return Response.json(
      { code: "share_not_found", error: "Shared conversation not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  return Response.json(
    {
      conversation: {
        token: share.token,
        title: share.title,
        createdAt: share.createdAt,
        transcript: share.transcript.map((entry) => ({
          role: entry.role,
          text: entry.text,
          ...(typeof entry.blocked === "boolean" ? { blocked: entry.blocked } : {}),
        })),
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
