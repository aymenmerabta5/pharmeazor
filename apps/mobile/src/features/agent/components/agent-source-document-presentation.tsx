import * as React from "react";
import { Platform, View } from "react-native";
import { Text } from "@/components/ui/text";
import {
  pdfInlineStrategy,
  sourceDocumentPresentation,
  type SourceServedAs,
} from "../document-viewer";
import type { MobileSourceDocumentView } from "../queries";
import type { SourceDocumentAnnotations, SourceDocumentOpenRequest } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";
import { AgentSourceDocumentLayer } from "./agent-source-document-layer";
import { AgentSourceDocumentPdfBranch } from "./agent-source-document-pdf-branch";
import { AgentSourceDocumentText } from "./agent-source-document-text";

/**
 * The ready document's presentation branch of the viewer body.
 *
 * Chooses the text, inline-PDF or unsupported surface from the served file's
 * kind (a pure presentation rule in `document-viewer`), then layers the
 * annotation editor/list named after that surface. The pdf/text callbacks
 * stay with the workflow in `use-source-document`; this view only renders
 * the branch it is handed.
 */
export function AgentSourceDocumentPresentation({
  request,
  document,
  busy,
  pdfUri,
  pdfState,
  extractedText,
  extractedState,
  annotations,
  preferExtractedText,
  extractedOverrideText,
  extractedOverrideState,
  onShowExtractedText,
  onDownload,
  copy,
}: {
  request: SourceDocumentOpenRequest | null;
  document: MobileSourceDocumentView;
  busy: boolean;
  pdfUri: string | null;
  pdfState: "idle" | "loading" | "ready" | "error";
  extractedText: string | null;
  extractedState: "idle" | "loading" | "ready" | "error";
  annotations: SourceDocumentAnnotations;
  preferExtractedText: boolean;
  extractedOverrideText: string | null;
  extractedOverrideState: "idle" | "loading" | "ready" | "error";
  onShowExtractedText: () => void;
  onDownload: (chunkId: string, variant?: SourceServedAs) => void;
  copy: ViewerCopy;
}): React.JSX.Element {
  const presentation = sourceDocumentPresentation({
    kind: document.kind,
    servedAs: document.servedAs,
  });
  const annotationSurface = {
    annotations: annotations.items,
    annotateMode: annotations.annotateMode,
    editor: annotations.editor,
    focusAnnotationId: annotations.focusAnnotationId,
    onParagraphPress: annotations.handleParagraphTap,
  };
  const inlinePdf = pdfInlineStrategy(Platform.OS);
  const overrideTextReady =
    preferExtractedText && extractedOverrideState === "ready" && extractedOverrideText !== null;
  // Paragraphs are on screen in text mode, in the Android extracted-text PDF
  // fallback, and in the requested text override of an inline PDF.
  const textSurfaceActive =
    presentation.mode === "text" ||
    (presentation.mode === "pdf" && (inlinePdf === "extracted-text" || overrideTextReady));
  const canOpenInText =
    presentation.mode === "pdf" && inlinePdf === "webview" && !preferExtractedText;
  const selectAnnotation = (annotationId: string): void => {
    if (canOpenInText) onShowExtractedText();
    annotations.focusAnnotation(annotationId);
  };
  const editAnnotation = (annotationId: string): void => {
    if (canOpenInText) onShowExtractedText();
    annotations.openEdit(annotationId);
  };

  return (
    <View className="gap-2">
      {presentation.showOriginalUnavailable ? (
        <Text
          accessibilityLiveRegion="polite"
          className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-5 text-warning"
        >
          {copy.extracted}
        </Text>
      ) : null}
      {presentation.mode === "text" && document.text !== null ? (
        <AgentSourceDocumentText
          text={document.text}
          passage={request?.passage ?? null}
          copy={copy}
          {...annotationSurface}
        />
      ) : presentation.mode === "pdf" ? (
        <AgentSourceDocumentPdfBranch
          passage={request?.passage ?? null}
          pdfUri={pdfUri}
          pdfState={pdfState}
          extractedText={extractedText}
          extractedState={extractedState}
          preferExtractedText={preferExtractedText}
          extractedOverrideText={extractedOverrideText}
          extractedOverrideState={extractedOverrideState}
          copy={copy}
          annotationSurface={annotationSurface}
        />
      ) : (
        <Text className="text-xs leading-5 text-muted-foreground">{copy.unsupported}</Text>
      )}
      <AgentSourceDocumentLayer
        presentation={presentation}
        annotations={annotations}
        copy={copy}
        busy={busy}
        fileName={document.fileName}
        textSurfaceActive={textSurfaceActive}
        canOpenInText={canOpenInText}
        onOpenInText={onShowExtractedText}
        onSelectAnnotation={selectAnnotation}
        onEditAnnotation={editAnnotation}
        onDownload={(variant) => request && onDownload(request.chunkId, variant)}
      />
    </View>
  );
}
