import * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import type { ViewerCopy } from "../viewer-copy";
import { AgentSourceDocumentPdf } from "./agent-source-document-pdf";
import {
  AgentSourceDocumentText,
  type SourceDocumentAnnotationSurface,
} from "./agent-source-document-text";

/**
 * The PDF-mode branch of the document presentation: the extracted-text
 * override (loading, then the marked text under the passage card) or the
 * inline PDF surface itself. The passage card stays above every variant so
 * the clicked passage is always readable as text.
 */
export function AgentSourceDocumentPdfBranch({
  passage,
  pdfUri,
  pdfState,
  extractedText,
  extractedState,
  preferExtractedText,
  extractedOverrideText,
  extractedOverrideState,
  copy,
  annotationSurface,
}: {
  passage: string | null;
  pdfUri: string | null;
  pdfState: "idle" | "loading" | "ready" | "error";
  extractedText: string | null;
  extractedState: "idle" | "loading" | "ready" | "error";
  preferExtractedText: boolean;
  extractedOverrideText: string | null;
  extractedOverrideState: "idle" | "loading" | "ready" | "error";
  copy: ViewerCopy;
  annotationSurface: SourceDocumentAnnotationSurface;
}): React.JSX.Element {
  const overrideTextReady =
    preferExtractedText && extractedOverrideState === "ready" && extractedOverrideText !== null;
  const passageCard = passage ? (
    <Text
      numberOfLines={6}
      style={{ writingDirection: "auto" }}
      className="rounded-xl border border-border/70 bg-secondary/30 p-3 text-xs leading-5 text-foreground/85"
    >
      {passage}
    </Text>
  ) : null;

  if (preferExtractedText && extractedOverrideState === "loading") {
    return (
      <Text className="text-sm text-muted-foreground" accessibilityLiveRegion="polite">
        {copy.loading}
      </Text>
    );
  }
  if (overrideTextReady) {
    return (
      <View className="gap-2">
        {passageCard}
        <AgentSourceDocumentText
          text={extractedOverrideText}
          passage={passage}
          copy={copy}
          {...annotationSurface}
        />
      </View>
    );
  }
  return (
    <View className="gap-2">
      {passageCard}
      <AgentSourceDocumentPdf
        pdfUri={pdfUri}
        pdfState={pdfState}
        extractedText={extractedText}
        extractedState={extractedState}
        passage={passage}
        copy={copy}
        annotationSurface={annotationSurface}
      />
    </View>
  );
}
