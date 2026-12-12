import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Linking, Platform } from "react-native";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import type { SourceServedAs } from "./document-viewer";

/** What a document action did, so the view reports only a real absence. */
export type SourceDocumentOutcome = "shared" | "opened" | "sharing_unavailable";

const CACHE_DIRECTORY = "agent-documents";

/**
 * The authenticated route that serves the document behind a passage.
 *
 * Only the chunk id is sent: the server resolves the artifact, the document
 * row and the stored object from it, so no path or URL crosses the wire.
 * `download=1` asks for the attachment form, and `variant` names the exact
 * form so a Markdown download is never labelled as the original file.
 */
function sourceDocumentUrl(chunkId: string, variant?: SourceServedAs, download = true): string {
  const params = new URLSearchParams({ chunk: chunkId });
  if (download) params.set("download", "1");
  if (variant) params.set("variant", variant);
  return `${resolveMobileApiBaseUrl()}/api/agent/documents?${params.toString()}`;
}

/**
 * The route URL the inline PDF surface loads on web.
 *
 * Without `download=1` the browser renders the document itself; the session
 * cookie travels because the Expo web origin is the API origin. Native
 * surfaces never load this URL: they download the bytes first (below) and
 * hand the WebView a local file, so no credential header crosses into it.
 */
export function sourceDocumentInlineUrl(chunkId: string): string {
  return sourceDocumentUrl(chunkId, undefined, false);
}

async function downloadToCache(
  chunkId: string,
  variant: SourceServedAs | undefined,
  directoryName: string,
): Promise<File> {
  const origin = resolveMobileApiBaseUrl();
  const headers = await mobileRouteHeaders();
  headers.Origin = origin;
  headers["Sec-Fetch-Site"] = "same-origin";
  const directory = new Directory(Paths.cache, directoryName);
  directory.create({ intermediates: true, idempotent: true });
  return File.downloadFileAsync(sourceDocumentUrl(chunkId, variant), directory, {
    headers,
    idempotent: true,
  });
}

/**
 * Resolve the URI the inline PDF surface renders for one passage's document.
 *
 * Web: the authenticated route URL above. Native: the same authenticated
 * download the share sheet uses, cached per chunk so two documents sharing a
 * file name (or two versions of one document) never overwrite each other, and
 * returned as the local file URI the iOS WebView renders itself.
 */
export async function resolveInlinePdfUri(chunkId: string): Promise<string> {
  if (Platform.OS === "web") return sourceDocumentInlineUrl(chunkId);
  const file = await downloadToCache(chunkId, undefined, encodeURIComponent(chunkId));
  return file.uri;
}

/**
 * Fetch the document behind a passage and hand it to the platform.
 *
 * Auth: the Better Auth session cookie is read from the keychain exactly like
 * the oRPC and share transports, and the native CSRF marker travels with it.
 * The route also enforces its trusted-origin boundary, and a native fetch has
 * no browser origin, so the configured application origin is asserted the same
 * way the share transport already does.
 *
 * Native: the file is downloaded into the cache with the authenticated
 * headers, then offered through the share sheet. The cached copy is kept: the
 * receiving application may still read it after the sheet closes, and the OS
 * reclaims the cache directory when it needs the space.
 *
 * Web: the browser owns the session cookie and the origin, so a plain
 * navigation to the same route lets the browser download the attachment.
 */
export async function downloadSourceDocument(
  chunkId: string,
  variant?: SourceServedAs,
): Promise<SourceDocumentOutcome> {
  if (Platform.OS === "web") {
    await Linking.openURL(sourceDocumentUrl(chunkId, variant));
    return "opened";
  }
  const file = await downloadToCache(chunkId, variant, CACHE_DIRECTORY);
  if (!(await Sharing.isAvailableAsync())) return "sharing_unavailable";
  await Sharing.shareAsync(file.uri, {
    mimeType: file.type || undefined,
    dialogTitle: file.name,
  });
  return "shared";
}
