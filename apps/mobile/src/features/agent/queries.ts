import { useCallback, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import { currentQueryAuthGeneration, subscribeQueryAuthGeneration } from "@/lib/query-client";
import { useAuth } from "@/hooks/use-auth";
import {
  parseAnnotationLayer,
  parseDocumentVersions,
  servedAsFromResponse,
  type DocumentVersionsView,
  type MobileDocumentKind,
  type SavedAnnotationBundle,
  type SourceServedForm,
} from "./document-viewer";

export function useAgentOwnership() {
  const client = useQueryClient();
  const subscribe = useCallback(
    (changed: () => void) => subscribeQueryAuthGeneration(client, changed),
    [client],
  );
  const read = useCallback(() => currentQueryAuthGeneration(client), [client]);
  const generation = useSyncExternalStore(subscribe, read, () => 0);
  const identity = useAuth();
  return { generation, isPending: identity.isPending, isAuthenticated: identity.isAuthenticated };
}

/** A document request that answered with an HTTP error. */
export class SourceDocumentRequestError extends Error {
  constructor(readonly httpStatus: number) {
    super(`The source document request failed with ${httpStatus}.`);
    this.name = "SourceDocumentRequestError";
  }
}

/** How the served document can be presented on a mobile surface. */
export type MobileSourceDocumentKind = MobileDocumentKind;

export interface MobileSourceDocumentView {
  readonly kind: MobileSourceDocumentKind;
  /** The served text, for a text document; null otherwise. */
  readonly text: string | null;
  /** Which form the route served, or `unknown` when the response cannot say. */
  readonly servedAs: SourceServedForm;
  readonly fileName: string | null;
}

function contentTypeKind(contentType: string | null): MobileSourceDocumentKind {
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("text/")) return "text";
  return "unsupported";
}

function contentDispositionFileName(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]).trim() || null;
    } catch {
      return encoded[1].trim() || null;
    }
  }
  return /filename="?([^";]+)"?/i.exec(header)?.[1]?.trim() || null;
}

async function routeHeaders(): Promise<Record<string, string>> {
  const headers = await mobileRouteHeaders();
  // Native requests have no browser origin, so the configured origin is
  // asserted explicitly, exactly like the share and download transports. On
  // Expo web the browser owns both headers.
  if (Platform.OS !== "web") {
    headers.Origin = resolveMobileApiBaseUrl();
    headers["Sec-Fetch-Site"] = "same-origin";
  }
  return headers;
}

/**
 * Read the document behind a passage for in-app display.
 *
 * Only the chunk id is sent; the server resolves the artifact, the document and
 * the stored object. Text is read as text. A PDF body is cancelled here: the
 * inline surface resolves its own URI (`resolveInlinePdfUri` in
 * `source-document.ts`) once this read has classified the document, so the
 * bytes are never buffered just to learn the file name and served form.
 */
export async function readSourceDocument(
  chunkId: string,
  signal: AbortSignal,
): Promise<MobileSourceDocumentView> {
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/documents?chunk=${encodeURIComponent(chunkId)}`,
    {
      signal,
      headers: { ...(await routeHeaders()), Accept: "text/*, application/pdf;q=0.9" },
    },
  );
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  const contentType = response.headers.get("content-type");
  const fileName = contentDispositionFileName(response.headers.get("content-disposition"));
  const servedAs = servedAsFromResponse(
    response.headers.get("x-source-served-as"),
    contentType,
    fileName,
  );
  const kind = contentTypeKind(contentType);
  if (kind !== "text") {
    await response.body?.cancel();
    return { kind, text: null, servedAs, fileName };
  }
  return {
    kind,
    text: await response.text(),
    servedAs,
    fileName,
  };
}

/**
 * Read the superseded versions of the document behind a passage.
 *
 * The response is validated at the surface: a malformed history throws instead
 * of rendering a partial list as complete.
 */
export async function readDocumentVersions(
  chunkId: string,
  signal: AbortSignal,
): Promise<DocumentVersionsView> {
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/documents/versions?chunk=${encodeURIComponent(chunkId)}`,
    { signal, headers: await routeHeaders() },
  );
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  return parseDocumentVersions(await response.json());
}

/**
 * Read the extracted Markdown of the document behind a passage.
 *
 * The Android inline PDF surface shows this text where the platform WebView
 * cannot render the PDF itself; the passage highlight then works exactly like
 * the text viewer's. Only the chunk id is sent, like every document read.
 */
export async function readExtractedSourceDocument(
  chunkId: string,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/documents?chunk=${encodeURIComponent(chunkId)}&variant=extracted`,
    {
      signal,
      headers: { ...(await routeHeaders()), Accept: "text/*" },
    },
  );
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  return response.text();
}

/**
 * Read the saved annotation layer of one document, if this user has one.
 *
 * The same route the web viewer reads: the server resolves the artifact from
 * the chunk id and scopes the row to the caller. A missing, stale or malformed
 * layer is treated as absent (`parseAnnotationLayer`), never half-restored.
 * The native surface validates and counts the bundle; it has no EmbedPDF
 * editing surface to restore marks into.
 */
export async function readAnnotationLayer(
  chunkId: string,
  signal: AbortSignal,
): Promise<SavedAnnotationBundle | null> {
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/documents/annotations?chunk=${encodeURIComponent(chunkId)}`,
    { signal, headers: await routeHeaders() },
  );
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  return parseAnnotationLayer(await response.json());
}

/**
 * Persist the annotation layer of one source document for the signed-in user.
 *
 * The same route the web viewer writes. Returns the item count the server
 * stored. The native surface has no editing marks of its own, so it re-saves
 * the loaded layer unchanged; the caller reports saved or failed from this
 * result, never optimistically.
 */
export async function saveAnnotationLayer(input: {
  readonly chunkId: string;
  readonly bundle: SavedAnnotationBundle;
}): Promise<number> {
  const headers = await routeHeaders();
  headers["Content-Type"] = "application/json";
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/documents/annotations`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new SourceDocumentRequestError(response.status);
  const body: unknown = await response.json();
  return typeof body === "object" &&
    body !== null &&
    typeof (body as Record<string, unknown>).items === "number"
    ? ((body as Record<string, unknown>).items as number)
    : 0;
}
