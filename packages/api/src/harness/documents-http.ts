import "server-only";
import {
  isInlineType,
  resolveSourceDocument,
  safeFileName,
} from "../adapters/retrieval/source-documents";
import { resolveAuthenticatedEveActor } from "./actor";
import { configuredBrowserOrigin, hasTrustedBrowserOrigin } from "./policy";
import { privateResponse } from "./upstream";

/**
 * Serve the original collected document behind a cited passage.
 *
 * The caller supplies only a chunk id. Everything else - the artifact, the
 * document row, the source document id, the stored object - is resolved from
 * the database, so a request cannot name a path or a URL. The response is
 * private: an authenticated, verified session is required, and the document is
 * never cached by shared proxies.
 *
 * Untrusted regulator content is served defensively: HTML/XML/JSON arrive as
 * plain text, only PDF and plain-text formats render inline, and everything
 * else is an attachment.
 */
export async function handleAgentDocumentRequest(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return privateResponse(405, "method_not_allowed", "Use GET.");
  }
  const browserOrigin = configuredBrowserOrigin();
  if (!browserOrigin) {
    return privateResponse(503, "auth_not_configured", "Authentication is not configured.");
  }
  if (!hasTrustedBrowserOrigin(request, browserOrigin)) {
    return privateResponse(403, "invalid_origin", "The request origin is not trusted.");
  }
  let actor;
  try {
    actor = await resolveAuthenticatedEveActor(new Headers(request.headers));
  } catch {
    return privateResponse(503, "identity_unavailable", "Identity verification is unavailable.");
  }
  if (!actor) return privateResponse(401, "authentication_required", "Sign in to continue.");
  if (!actor.emailVerified) {
    return privateResponse(403, "email_verification_required", "Verify your email address.");
  }

  const params = new URL(request.url).searchParams;
  const chunkId = params.get("chunk") ?? "";
  let document;
  try {
    document = await resolveSourceDocument(chunkId);
  } catch {
    return privateResponse(503, "document_unavailable", "The source document is unavailable.");
  }
  if (!document) {
    return privateResponse(404, "document_not_found", "No source document for this passage.");
  }

  const download = params.get("download") === "1" || !isInlineType(document.contentType);
  const fileName = safeFileName(document.fileName);
  const headers = new Headers({
    "Content-Type": document.bytes ? document.contentType : "text/markdown; charset=utf-8",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName}"`,
    "Cache-Control": "private, no-store",
    Vary: "Cookie, Origin",
    "X-Content-Type-Options": "nosniff",
  });
  // Text formats are passive bytes; PDFs need the browser's own viewer, which a
  // sandbox policy can break, so the strict policy is applied to text only.
  if (!download && document.contentType !== "application/pdf") {
    headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  }
  const bytes = document.bytes ?? new TextEncoder().encode(document.contentMarkdown);
  return new Response(Uint8Array.from(bytes), { headers });
}
