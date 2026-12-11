import { useCallback, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import { currentQueryAuthGeneration, subscribeQueryAuthGeneration } from "@/lib/query-client";
import { useAuth } from "@/hooks/use-auth";
import {
  parseDocumentVersions,
  servedAsFromResponse,
  type DocumentVersionsView,
  type MobileDocumentKind,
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
 * the stored object. Text is read as text. A PDF is not buffered: the native
 * surface has no PDF renderer, so the body is cancelled and the viewer offers
 * the authenticated download instead.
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
