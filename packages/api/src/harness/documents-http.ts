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

/** Which form of the document the caller asked for. */
export type SourceDocumentVariant = "original" | "extracted";

/** Response header that states what was really served, so the client never guesses. */
export const SOURCE_SERVED_AS_HEADER = "X-Source-Served-As";

/** The requested variant, or null when the parameter is absent or unknown. */
export function sourceDocumentVariant(params: URLSearchParams): SourceDocumentVariant | null {
  const value = params.get("variant");
  return value === "original" || value === "extracted" ? value : null;
}

/**
 * The honest name of the extracted Markdown.
 *
 * The extracted text is Markdown whatever the collected file was, so it is
 * named `.md` instead of keeping a `.pdf` or `.docx` extension that would lie
 * about its bytes.
 */
export function extractedFileName(fileName: string): string {
  const safe = safeFileName(fileName);
  const dot = safe.lastIndexOf(".");
  const extension = dot > 0 ? safe.slice(dot + 1).toLowerCase() : "";
  if (extension === "md" || extension === "markdown") return safe;
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  return `${base || "document"}.md`;
}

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
 *
 * The response always states which form it served (`X-Source-Served-As`), so a
 * client never has to guess whether it holds the original or the clean
 * Markdown. `variant=original` fails closed instead of silently answering with
 * the Markdown, and `variant=extracted` serves the Markdown on demand.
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
  const variant = sourceDocumentVariant(params);
  let document;
  try {
    document = await resolveDocument(chunkId);
  } catch {
    return privateResponse(503, "document_unavailable", "The source document is unavailable.");
  }
  if (!document) {
    return privateResponse(404, "document_not_found", "No source document for this passage.");
  }

  const requestedDownload = params.get("download") === "1";
  const originalBytes = document.bytes;
  // An explicit original request is refused instead of silently answering with
  // the extracted Markdown under the original file name.
  if (variant === "original" && !originalBytes) {
    return privateResponse(
      404,
      "original_unavailable",
      "The original file is unavailable for this passage.",
    );
  }
  const serveExtracted = variant === "extracted" || !originalBytes;
  const extractedBytes = new TextEncoder().encode(document.contentMarkdown);
  const bytes = serveExtracted ? extractedBytes : originalBytes;
  const servedAs: SourceDocumentVariant = serveExtracted ? "extracted" : "original";
  // A declared PDF renders inline only when the bytes really are one; anything
  // else is untrusted data and is forced to a download. Extracted Markdown is
  // passive text and may render inline under a sandbox policy.
  const inline =
    !requestedDownload &&
    (serveExtracted ||
      (isInlineType(document.contentType) &&
        (document.contentType !== "application/pdf" || isPdfBytes(bytes))));
  const servedType = serveExtracted
    ? "text/markdown; charset=utf-8"
    : document.contentType === "application/pdf" && !isPdfBytes(bytes)
      ? "text/plain"
      : document.contentType;
  const headers = new Headers({
    "Content-Type": servedType,
    "Content-Disposition": contentDisposition(
      inline ? "inline" : "attachment",
      serveExtracted ? extractedFileName(document.fileName) : safeFileName(document.fileName),
    ),
    "Cache-Control": "private, no-store",
    Vary: "Cookie, Origin",
    "X-Content-Type-Options": "nosniff",
    // The viewer reads both headers; a cross-origin client (Expo web) may only
    // read them when they are explicitly exposed.
    "Access-Control-Expose-Headers": "Content-Disposition, X-Source-Served-As",
    [SOURCE_SERVED_AS_HEADER]: servedAs,
  });
  // Text formats are passive bytes; PDFs need the browser's own viewer, which a
  // sandbox policy can break, so the strict policy is applied to text only.
  if (inline && servedType !== "application/pdf") {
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
