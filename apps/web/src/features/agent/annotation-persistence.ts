/**
 * The persistence port for annotations made in the source-document viewer.
 *
 * The installed EmbedPDF viewer supports notes, highlights, text markup and
 * freehand drawing in-session: the annotation plugin keeps them in memory and
 * they are lost when the sheet closes. Nothing is saved today, and this module
 * never pretends otherwise.
 *
 * Saving them needs a new authenticated write route, because the existing
 * source-document route is read-only. The exact request this surface would send
 * once that route exists:
 *
 *   POST /api/agent/documents/annotations
 *   Content-Type: application/json
 *   {
 *     chunkId: string;              // the first chunk of the document, as opened
 *     artifactId: string;           // chunkId.split("#")[0]
 *     documentId: string | null;     // the resolved source document, when known
 *     baseSha256?: string;          // the version the annotations were made on
 *     annotations: AgentAnnotationRecord[];
 *   }
 *
 * The server would resolve the document from the chunk id (never from a client
 * path), check that the session may read it, and store the annotation layer
 * keyed by user and artifact. An alternative shape saves the whole annotated
 * PDF (`documents.download()`) as multipart bytes to the same route, which
 * keeps the original page content authoritative and needs a matching byte
 * limit.
 */

/** One annotation as the viewer exports it, flattened to a serializable record. */
export interface AgentAnnotationRecord {
  /** The page the annotation sits on, zero-based. */
  readonly pageIndex: number;
  /** The annotation kind, such as `highlight`, `ink` or `freetext`. */
  readonly kind: string;
  /** The note text, when the kind carries one. */
  readonly contents: string | null;
  /** The viewer's own annotation fields, kept verbatim for a lossless round trip. */
  readonly fields: Readonly<Record<string, unknown>>;
}

/** The write this surface would make. */
export interface SaveAgentAnnotationsRequest {
  readonly chunkId: string;
  readonly artifactId: string;
  readonly documentId: string | null;
  readonly baseSha256?: string;
  readonly annotations: readonly AgentAnnotationRecord[];
}

/** What a save attempt reports. `unavailable` is a real outcome, not a success. */
export type SaveAgentAnnotationsResult =
  | { readonly status: "saved"; readonly saved: number }
  | { readonly status: "unavailable"; readonly reason: string };

/** The port a future server adapter implements. */
export interface AgentAnnotationPersistencePort {
  save(request: SaveAgentAnnotationsRequest): Promise<SaveAgentAnnotationsResult>;
}

/**
 * The only implementation that exists: there is no write endpoint yet.
 *
 * Wire a real adapter here when the route ships; until then the viewer keeps
 * annotations in-session and the UI says so.
 */
export const agentAnnotationPersistence: AgentAnnotationPersistencePort = {
  async save(): Promise<SaveAgentAnnotationsResult> {
    return {
      status: "unavailable",
      reason: "No endpoint accepts saved annotations.",
    };
  },
};
