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
function sourceDocumentUrl(chunkId: string, variant?: SourceServedAs): string {
  const params = new URLSearchParams({ chunk: chunkId, download: "1" });
  if (variant) params.set("variant", variant);
  return `${resolveMobileApiBaseUrl()}/api/agent/documents?${params.toString()}`;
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
  const origin = resolveMobileApiBaseUrl();
  const url = sourceDocumentUrl(chunkId, variant);
  if (Platform.OS === "web") {
    await Linking.openURL(url);
    return "opened";
  }
  const headers = await mobileRouteHeaders();
  headers.Origin = origin;
  headers["Sec-Fetch-Site"] = "same-origin";
  const directory = new Directory(Paths.cache, CACHE_DIRECTORY);
  directory.create({ intermediates: true, idempotent: true });
  const file = await File.downloadFileAsync(url, directory, { headers, idempotent: true });
  if (!(await Sharing.isAvailableAsync())) return "sharing_unavailable";
  await Sharing.shareAsync(file.uri, {
    mimeType: file.type || undefined,
    dialogTitle: file.name,
  });
  return "shared";
}
