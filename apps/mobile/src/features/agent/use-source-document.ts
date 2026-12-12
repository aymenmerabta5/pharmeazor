import * as React from "react";
import type { SourceServedAs } from "./document-viewer";
import {
  useSourceDocumentDownload,
  type SourceDocumentNotice,
} from "./use-source-document-download";
import {
  useSourceDocumentReads,
  type DocumentVersionsState,
  type SourceDocumentReadState,
} from "./use-source-document-reads";
import { useSourceDocumentPdf } from "./use-source-document-pdf";
import {
  useSourceDocumentAnnotations,
  type SourceDocumentAnnotations,
} from "./use-source-document-annotations";
import { readExtractedSourceDocument } from "./queries";

export type { SourceDocumentNotice } from "./use-source-document-download";
export type { DocumentVersionsState, SourceDocumentReadState } from "./use-source-document-reads";
export type {
  AnnotationEditorTarget,
  AnnotationLoadState,
  AnnotationSaveState,
  SourceDocumentAnnotations,
} from "./use-source-document-annotations";
export type { MobileAnnotation } from "./document-viewer";

/** The passage the reader opened the viewer from, with the evidence it came from. */
export interface SourceDocumentOpenRequest {
  readonly chunkId: string;
  readonly passage: string | null;
  readonly title: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly publicationDate: string | null;
  readonly collectedAt: string | null;
}

export interface SourceDocumentState {
  readonly downloadingChunkId: string | null;
  readonly notice: SourceDocumentNotice | null;
  /** Download one form of the document; the variant defaults to what the route can read. */
  readonly download: (chunkId: string, variant?: SourceServedAs) => void;
  readonly openRequest: SourceDocumentOpenRequest | null;
  readonly documentState: SourceDocumentReadState | null;
  readonly versions: DocumentVersionsState;
  /** The URI the inline PDF surface renders, once resolved for the open PDF. */
  readonly pdfUri: string | null;
  readonly pdfState: "idle" | "loading" | "ready" | "error";
  /** The extracted text, for the platform whose WebView cannot render a PDF. */
  readonly extractedText: string | null;
  readonly extractedState: "idle" | "loading" | "ready" | "error";
  readonly annotations: SourceDocumentAnnotations;
  /** Show the extracted text of an inline PDF instead of the PDF surface. */
  readonly preferExtractedText: boolean;
  readonly extractedOverrideText: string | null;
  readonly extractedOverrideState: "idle" | "loading" | "ready" | "error";
  readonly showExtractedText: () => void;
  readonly open: (request: SourceDocumentOpenRequest) => void;
  readonly close: () => void;
  readonly retryDocument: () => void;
}

/**
 * Owns the source viewer workflow: which passage is open, the document read,
 * its version history, and the download transfer.
 *
 * One chunk at a time. Every read is aborted when the viewer closes or another
 * passage opens, and every result is keyed by the chunk it was requested for,
 * so a slow response can never describe a document the reader left. The remote
 * calls themselves live in `queries.ts` and `source-document.ts`; the reads,
 * the PDF surface, the annotations and the download each own their lifecycle
 * in a composed sub-hook, and opening a passage resets them all.
 */
export function useSourceDocument(): SourceDocumentState {
  const [openRequest, setOpenRequest] = React.useState<SourceDocumentOpenRequest | null>(null);
  const openChunkId = openRequest?.chunkId ?? null;

  const reads = useSourceDocumentReads(openChunkId);
  const readyPdfChunkId =
    openChunkId !== null &&
    reads.documentState?.status === "ready" &&
    reads.documentState.document.kind === "pdf"
      ? openChunkId
      : null;
  const pdf = useSourceDocumentPdf({ openChunkId, readyPdfChunkId });
  const annotationsWorkflow = useSourceDocumentAnnotations({ openChunkId });
  const transfer = useSourceDocumentDownload();

  // The extracted-text override: on the inline PDF surface (iOS/web) the
  // reader can switch to the text variant so quote-anchored annotations stay
  // reachable and editable. Loaded only on request, keyed by chunk like
  // every other read, and reset whenever a document opens or closes.
  const [preferExtractedText, setPreferExtractedText] = React.useState(false);
  const [overrideRead, setOverrideRead] = React.useState<{
    readonly chunkId: string;
    readonly text: string | null;
    readonly state: "ready" | "error";
  } | null>(null);

  React.useEffect(() => {
    if (!preferExtractedText || !readyPdfChunkId) return;
    const requested = readyPdfChunkId;
    const controller = new AbortController();
    void readExtractedSourceDocument(requested, controller.signal)
      .then((text) => {
        if (!controller.signal.aborted) {
          setOverrideRead({ chunkId: requested, text, state: "ready" });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOverrideRead({ chunkId: requested, text: null, state: "error" });
        }
      });
    return () => controller.abort();
  }, [preferExtractedText, readyPdfChunkId]);

  const showExtractedText = React.useCallback((): void => {
    setPreferExtractedText(true);
  }, []);

  const open = React.useCallback(
    (request: SourceDocumentOpenRequest): void => {
      reads.resetReads();
      pdf.resetPdf();
      annotationsWorkflow.resetAnnotations();
      setPreferExtractedText(false);
      setOverrideRead(null);
      setOpenRequest(request);
    },
    [reads.resetReads, pdf.resetPdf, annotationsWorkflow.resetAnnotations],
  );
  const close = React.useCallback((): void => {
    setPreferExtractedText(false);
    setOverrideRead(null);
    setOpenRequest(null);
  }, []);

  return {
    downloadingChunkId: transfer.downloadingChunkId,
    notice: transfer.notice,
    download: transfer.download,
    openRequest,
    documentState: reads.documentState,
    versions: reads.versions,
    pdfUri: pdf.pdfUri,
    pdfState: pdf.pdfState,
    extractedText: pdf.extractedText,
    extractedState: pdf.extractedState,
    annotations: annotationsWorkflow.annotations,
    preferExtractedText,
    extractedOverrideText:
      overrideRead?.chunkId === openChunkId && overrideRead.state === "ready"
        ? overrideRead.text
        : null,
    extractedOverrideState:
      !preferExtractedText || !readyPdfChunkId
        ? "idle"
        : overrideRead?.chunkId === openChunkId
          ? overrideRead.state
          : "loading",
    showExtractedText,
    open,
    close,
    retryDocument: reads.retryDocument,
  };
}
