import { createContext, useContext } from "react";
import type { SourceServedAs } from "../document-viewer";
import type { SourceDocumentOpenRequest } from "../use-source-document";

/** The document actions the source views may read. */
export interface SourceDocumentActions {
  readonly downloadingChunkId: string | null;
  readonly notice: {
    readonly chunkId: string;
    readonly kind: "failed" | "sharing_unavailable";
  } | null;
  readonly download: (chunkId: string, variant?: SourceServedAs) => void;
  /** Open the viewer at one passage of a document. */
  readonly open: (request: SourceDocumentOpenRequest) => void;
}

export const SourceDocumentContext = createContext<SourceDocumentActions | null>(null);

/** The composed document workflow, or null outside its provider. */
export function useSourceDocumentActions(): SourceDocumentActions | null {
  return useContext(SourceDocumentContext);
}
