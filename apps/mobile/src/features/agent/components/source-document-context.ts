import { createContext, useContext } from "react";

/** The document-download state the source views may read. */
export interface SourceDocumentActions {
  readonly downloadingChunkId: string | null;
  readonly notice: {
    readonly chunkId: string;
    readonly kind: "failed" | "sharing_unavailable";
  } | null;
  readonly download: (chunkId: string) => void;
}

export const SourceDocumentContext = createContext<SourceDocumentActions | null>(null);

/** The composed download workflow, or null outside its provider. */
export function useSourceDocumentActions(): SourceDocumentActions | null {
  return useContext(SourceDocumentContext);
}
