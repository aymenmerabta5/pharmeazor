import { useEveAgent, type UseEveAgentOptions } from "eve/react";
import { installEveFacadeFetch } from "@/lib/eve-facade-fetch";
import { parseDocumentVersions, type DocumentVersionsView } from "./document-versions";
import {
  contentDispositionFileName,
  servedAsFromResponse,
  sourceDocumentKind,
  sourceDocumentUrl,
  type SourceDocumentView,
} from "./document-viewer";
import { isSavedAnnotationBundle, type SavedAnnotationBundle } from "./annotation-persistence";

// The Eve client appends its protocol prefix (`/eve/v1`) to the base URL.
// Rewrite that suffix before the request leaves the browser so the facade is
// always called at its canonical `/api/agent/harness/v1/*` path.
installEveFacadeFetch();

/**
 * Keep streaming state, subscriptions and cancellation owned by the Eve SDK.
 */
export function useAgentSession(options: Omit<UseEveAgentOptions, "baseUrl"> = {}) {
  return useEveAgent({ ...options, baseUrl: "/api/agent/harness/v1" });
}

/** A document request that answered with an HTTP error. */
export class SourceDocumentRequestError extends Error {
  constructor(readonly httpStatus: number) {
    super(`The source document request failed with ${httpStatus}.`);
    this.name = "SourceDocumentRequestError";
  }
}

/**
 * Read one served document, classifying it by its real media type.
 *
 * The request is same-origin with the session cookie, so the route resolves
 * the caller itself; no owner, path or URL is sent. A PDF is kept as bytes for
 * EmbedPDF, text is read for the scrollable text view, and anything else is
 * cancelled instead of being pulled into memory for a preview we cannot show.
 */
export async function readSourceDocument(
  chunkId: string,
  signal: AbortSignal,
): Promise<SourceDocumentView> {
  const response = await fetch(sourceDocumentUrl(chunkId), {
    signal,
    credentials: "same-origin",
    headers: { Accept: "application/pdf, text/*;q=0.9, */*;q=0.1" },
  });
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  const contentType = response.headers.get("content-type") ?? "";
  const fileName = contentDispositionFileName(response.headers.get("content-disposition"));
  const servedAs = servedAsFromResponse(
    response.headers.get("x-source-served-as"),
    contentType,
    fileName,
  );
  const kind = sourceDocumentKind(contentType);
  if (kind === "pdf") {
    const bytes = await response.arrayBuffer();
    return {
      chunkId,
      status: "ready",
      kind,
      contentType,
      fileName,
      servedAs,
      pdf: new Blob([bytes], { type: "application/pdf" }),
      text: null,
    };
  }
  if (kind === "text") {
    const text = await response.text();
    return {
      chunkId,
      status: "ready",
      kind,
      contentType,
      fileName,
      servedAs,
      pdf: null,
      text,
    };
  }
  await response.body?.cancel();
  return {
    chunkId,
    status: "ready",
    kind,
    contentType,
    fileName,
    servedAs,
    pdf: null,
    text: null,
  };
}

/**
 * Read the superseded versions of the document behind one passage.
 *
 * Same-origin with the session cookie; the server resolves the artifact from
 * the chunk id, so the client never names a document, a path or an owner. A
 * non-OK response is an HTTP error the panel reports, never an empty history
 * that would read as "this document never changed".
 */
export async function readDocumentVersions(
  chunkId: string,
  signal: AbortSignal,
): Promise<DocumentVersionsView> {
  const response = await fetch(
    `/api/agent/documents/versions?chunk=${encodeURIComponent(chunkId)}`,
    {
      signal,
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    },
  );
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  return parseDocumentVersions(await response.json());
}

/**
 * Read the saved annotation layer of one document, if this user has one.
 *
 * Same-origin with the session cookie; the server resolves the artifact from
 * the chunk id and scopes the row to the caller. A malformed layer is treated
 * as absent rather than imported half-way.
 */
export async function readAnnotationLayer(
  chunkId: string,
  signal: AbortSignal,
): Promise<SavedAnnotationBundle | null> {
  const response = await fetch(
    `/api/agent/documents/annotations?chunk=${encodeURIComponent(chunkId)}`,
    {
      signal,
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    },
  );
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null) return null;
  const layer = (body as Record<string, unknown>).layer;
  if (typeof layer !== "object" || layer === null) return null;
  // A layer from another version of the document is not restored.
  if ((layer as Record<string, unknown>).stale === true) return null;
  const bundle = (layer as Record<string, unknown>).bundle;
  return isSavedAnnotationBundle(bundle) ? bundle : null;
}
