import "server-only";
import {
  isInlineType,
  isPdfBytes,
  resolveSourceDocument,
  safeFileName,
  type SourceDocument,
} from "../adapters/retrieval/source-documents";
import { resolveAuthenticatedEveActor, type AuthenticatedEveActor } from "./actor";
import { configuredBrowserOrigin, hasTrustedBrowserOrigin } from "./policy";
import { privateResponse } from "./upstream";

/** The boundary's dependencies; production uses the defaults, a test injects them. */
export interface AgentDocumentDependencies {
  readonly resolveActor?: (headers: Headers) => Promise<AuthenticatedEveActor | null>;
  readonly browserOrigin?: () => string | null;
  readonly trustsOrigin?: (request: Request, origin: string) => boolean;
  readonly resolveDocument?: (chunkId: string) => Promise<SourceDocument | null>;
}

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
export async function handleAgentDocumentRequest(
  request: Request,
  dependencies: AgentDocumentDependencies = {},
): Promise<Response> {
  const resolveActor = dependencies.resolveActor ?? resolveAuthenticatedEveActor;
  const browserOrigin = dependencies.browserOrigin ?? configuredBrowserOrigin;
  const trustsOrigin = dependencies.trustsOrigin ?? hasTrustedBrowserOrigin;
  const resolveDocument = dependencies.resolveDocument ?? resolveSourceDocument;

  if (request.method !== "GET") {
    return privateResponse(405, "method_not_allowed", "Use GET.");
  }
  const origin = browserOrigin();
  if (!origin) {
    return privateResponse(503, "auth_not_configured", "Authentication is not configured.");
  }
  if (!trustsOrigin(request, origin)) {
    return privateResponse(403, "invalid_origin", "The request origin is not trusted.");
  }
  let actor;
  try {
    actor = await resolveActor(new Headers(request.headers));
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
    document = await resolveDocument(chunkId);
  } catch {
    return privateResponse(503, "document_unavailable", "The source document is unavailable.");
  }
  if (!document) {
    return privateResponse(404, "document_not_found", "No source document for this passage.");
  }

  const bytes = document.bytes ?? new TextEncoder().encode(document.contentMarkdown);
  const requestedDownload = params.get("download") === "1";
  // A declared PDF renders inline only when the bytes really are one; anything
  // else is untrusted data and is forced to a download.
  const inline =
    !requestedDownload &&
    isInlineType(document.contentType) &&
    (document.contentType !== "application/pdf" || isPdfBytes(bytes));
  const servedType = document.bytes
    ? document.contentType === "application/pdf" && !isPdfBytes(bytes)
      ? "text/plain"
      : document.contentType
    : "text/markdown; charset=utf-8";
  const headers = new Headers({
    "Content-Type": servedType,
    "Content-Disposition": contentDisposition(
      inline ? "inline" : "attachment",
      safeFileName(document.fileName),
    ),
    "Cache-Control": "private, no-store",
    Vary: "Cookie, Origin",
    "X-Content-Type-Options": "nosniff",
  });
  // Text formats are passive bytes; PDFs need the browser's own viewer, which a
  // sandbox policy can break, so the strict policy is applied to text only.
  if (inline && document.contentType !== "application/pdf") {
    headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  }
  return new Response(Uint8Array.from(bytes), { headers });
}

/**
 * A header-safe disposition: an ASCII fallback plus the RFC 5987 UTF-8 name.
 *
 * HTTP header values are byte strings, so a raw Arabic file name would throw
 * when the Response is constructed.
 */
export function contentDisposition(disposition: "inline" | "attachment", fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
