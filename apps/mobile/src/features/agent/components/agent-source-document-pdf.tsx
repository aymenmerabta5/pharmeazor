import * as React from "react";
import { Platform, View } from "react-native";
import { WebView } from "react-native-webview";
import { Text } from "@/components/ui/text";
import { passageRevealQuotes, pdfInlineStrategy } from "../document-viewer";
import type { ViewerCopy } from "../viewer-copy";
import {
  AgentSourceDocumentText,
  type SourceDocumentAnnotationSurface,
} from "./agent-source-document-text";

/**
 * The inline PDF surface of the source viewer.
 *
 * iOS and web render the PDF itself in a WebView: on iOS the authenticated
 * bytes were downloaded to a local file first (`pdfUri`), on web the browser
 * loads the same-origin route, so no credential ever crosses into the WebView.
 * The deep-link passage rides along as a `#search=` fragment (best effort:
 * viewers that honour it jump to the first quote of the shared reveal
 * sequence; the passage card above the surface always shows the text).
 *
 * Android's WebView cannot render a PDF and this app ships no native PDF
 * module, so Android shows the extracted text inline instead — flagged with
 * `pdfTextFallback`, passage-marked like the text viewer — while the original
 * stays one tap away on the download action. A surface failure is reported,
 * never replaced with a blank view.
 *
 * The WebView branch draws no annotation marks: mobile annotations anchor by
 * quote text, not PDF geometry, so on that surface they live in the panel's
 * list with a "read as text" switch to the extracted variant (see the body).
 * The extracted-text branch is a full annotation surface like the text viewer.
 */
export function AgentSourceDocumentPdf({
  pdfUri,
  pdfState,
  extractedText,
  extractedState,
  passage,
  copy,
  annotationSurface,
}: {
  pdfUri: string | null;
  pdfState: "idle" | "loading" | "ready" | "error";
  extractedText: string | null;
  extractedState: "idle" | "loading" | "ready" | "error";
  passage: string | null;
  copy: ViewerCopy;
  annotationSurface: SourceDocumentAnnotationSurface;
}): React.JSX.Element {
  const [failedUri, setFailedUri] = React.useState<string | null>(null);
  const strategy = pdfInlineStrategy(Platform.OS);
  const firstQuote = React.useMemo(
    () => (passage ? (passageRevealQuotes(passage)[0] ?? null) : null),
    [passage],
  );
  const sourceUri = React.useMemo(() => {
    if (!pdfUri) return null;
    return firstQuote ? `${pdfUri}#search=${encodeURIComponent(firstQuote)}` : pdfUri;
  }, [firstQuote, pdfUri]);

  if (strategy === "extracted-text") {
    if (extractedState === "ready" && extractedText !== null) {
      return (
        <View className="gap-2">
          <Text className="text-xs leading-5 text-muted-foreground">{copy.pdfTextFallback}</Text>
          <AgentSourceDocumentText
            text={extractedText}
            passage={passage}
            passageNotFound={copy.passageNotFound}
            copy={copy}
            {...annotationSurface}
          />
        </View>
      );
    }
    if (extractedState === "error") {
      return <Text className="text-xs leading-5 text-muted-foreground">{copy.pdfLoadFailed}</Text>;
    }
    return (
      <Text className="text-sm text-muted-foreground" accessibilityLiveRegion="polite">
        {copy.loading}
      </Text>
    );
  }

  if (pdfState === "error" || failedUri === sourceUri) {
    return <Text className="text-xs leading-5 text-muted-foreground">{copy.pdfLoadFailed}</Text>;
  }
  if (!sourceUri) {
    return (
      <Text className="text-sm text-muted-foreground" accessibilityLiveRegion="polite">
        {copy.loading}
      </Text>
    );
  }
  return (
    <WebView
      accessibilityLabel={copy.document}
      source={{ uri: sourceUri }}
      className="h-80 w-full rounded-xl border border-border/70 bg-secondary/30"
      onError={() => setFailedUri(sourceUri)}
      onHttpError={() => setFailedUri(sourceUri)}
    />
  );
}
