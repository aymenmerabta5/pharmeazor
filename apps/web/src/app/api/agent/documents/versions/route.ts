import { handleDocumentVersionsRequest } from "@repo/api/retrieval";

/**
 * Read-only history of the source document behind a passage.
 *
 * The caller names a chunk id; the artifact and its archived versions are
 * resolved server-side, and the response is private to the authenticated
 * reader. The handler lives in `@repo/api/retrieval` with the rest of the
 * retrieval transport.
 */
export async function GET(request: Request): Promise<Response> {
  return await handleDocumentVersionsRequest(request);
}
