import * as React from "react";
import { Platform } from "react-native";
import { resolveInlinePdfUri } from "./source-document";
import { readExtractedSourceDocument } from "./queries";
import { pdfInlineStrategy } from "./document-viewer";

interface PdfRead {
  readonly chunkId: string;
  readonly uri: string | null;
  readonly state: "ready" | "error";
}

interface ExtractedRead {
  readonly chunkId: string;
  readonly text: string | null;
  readonly state: "ready" | "error";
}

/**
 * The inline PDF surface of the open document: the URI it renders and, on the
 * platform whose WebView cannot render a PDF, the extracted text instead.
 *
 * Both load only once the document read has proven this document really is a
 * PDF, and every result is keyed by the chunk it was requested for, like the
 * document and versions reads.
 */
export function useSourceDocumentPdf(input: {
  readonly openChunkId: string | null;
  readonly readyPdfChunkId: string | null;
}) {
  const { openChunkId, readyPdfChunkId } = input;
  const [pdfRead, setPdfRead] = React.useState<PdfRead | null>(null);
  const [extractedRead, setExtractedRead] = React.useState<ExtractedRead | null>(null);

  React.useEffect(() => {
    if (!readyPdfChunkId) return;
    const requested = readyPdfChunkId;
    let cancelled = false;
    void resolveInlinePdfUri(requested)
      .then((uri) => {
        if (!cancelled) setPdfRead({ chunkId: requested, uri, state: "ready" });
      })
      .catch(() => {
        if (!cancelled) setPdfRead({ chunkId: requested, uri: null, state: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [readyPdfChunkId]);

  // Only the platform whose WebView cannot render a PDF reads the extracted
  // text; the WebView platforms render the document itself.
  React.useEffect(() => {
    if (!readyPdfChunkId || pdfInlineStrategy(Platform.OS) !== "extracted-text") return;
    const requested = readyPdfChunkId;
    const controller = new AbortController();
    void readExtractedSourceDocument(requested, controller.signal)
      .then((text) => {
        if (!controller.signal.aborted) {
          setExtractedRead({ chunkId: requested, text, state: "ready" });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setExtractedRead({ chunkId: requested, text: null, state: "error" });
        }
      });
    return () => controller.abort();
  }, [readyPdfChunkId]);

  const resetPdf = React.useCallback((): void => {
    setPdfRead(null);
    setExtractedRead(null);
  }, []);

  const pdfState: "idle" | "loading" | "ready" | "error" = !readyPdfChunkId
    ? "idle"
    : pdfRead?.chunkId === openChunkId
      ? pdfRead.state
      : "loading";
  const extractedState: "idle" | "loading" | "ready" | "error" = !readyPdfChunkId
    ? "idle"
    : extractedRead?.chunkId === openChunkId
      ? extractedRead.state
      : "loading";

  return {
    pdfUri: pdfRead?.chunkId === openChunkId && pdfRead.state === "ready" ? pdfRead.uri : null,
    pdfState,
    extractedText:
      extractedRead?.chunkId === openChunkId && extractedRead.state === "ready"
        ? extractedRead.text
        : null,
    extractedState,
    resetPdf,
  };
}

export type SourceDocumentPdf = ReturnType<typeof useSourceDocumentPdf>;
