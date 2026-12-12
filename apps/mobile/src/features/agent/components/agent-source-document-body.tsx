import * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import type { SourceServedAs } from "../document-viewer";
import type {
  SourceDocumentAnnotations,
  SourceDocumentNotice,
  SourceDocumentOpenRequest,
  SourceDocumentReadState,
} from "../use-source-document";
import { viewerCopy } from "../viewer-copy";
import { AgentSourceDocumentPresentation } from "./agent-source-document-presentation";

/**
 * The viewer's content shell: the explicit read states around the served
 * document, plus the download notice for the open chunk.
 *
 * The ready document itself is `AgentSourceDocumentPresentation` (text,
 * inline PDF or unsupported surface, with its annotation layer); this shell
 * only owns loading/error and the unsupported fallback when no document was
 * served at all.
 */
export function AgentSourceDocumentBody({
  request,
  documentState,
  downloadingChunkId,
  notice,
  pdfUri,
  pdfState,
  extractedText,
  extractedState,
  annotations,
  preferExtractedText,
  extractedOverrideText,
  extractedOverrideState,
  onShowExtractedText,
  onRetryDocument,
  onDownload,
}: {
  request: SourceDocumentOpenRequest | null;
  documentState: SourceDocumentReadState | null;
  downloadingChunkId: string | null;
  notice: SourceDocumentNotice | null;
  pdfUri: string | null;
  pdfState: "idle" | "loading" | "ready" | "error";
  extractedText: string | null;
  extractedState: "idle" | "loading" | "ready" | "error";
  annotations: SourceDocumentAnnotations;
  preferExtractedText: boolean;
  extractedOverrideText: string | null;
  extractedOverrideState: "idle" | "loading" | "ready" | "error";
  onShowExtractedText: () => void;
  onRetryDocument: () => void;
  onDownload: (chunkId: string, variant?: SourceServedAs) => void;
}): React.JSX.Element {
  const { locale } = usePlatformI18n();
  const t = useTranslations("agent");
  const common = useTranslations("common");
  const copy = viewerCopy(locale);
  const document = documentState?.status === "ready" ? documentState.document : null;
  const downloading = request !== null && downloadingChunkId === request.chunkId;
  const currentNotice =
    request !== null && notice?.chunkId === request.chunkId ? notice.kind : null;

  return (
    <View className="mt-3">
      {documentState === null || documentState.status === "loading" ? (
        <Text className="text-sm text-muted-foreground" accessibilityLiveRegion="polite">
          {copy.loading}
        </Text>
      ) : documentState.status === "error" ? (
        <View className="gap-2">
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {copy.error}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onRetryDocument}
            className="min-h-11 justify-center self-start active:opacity-70"
          >
            <Text className="text-xs font-medium text-primary">{common("retry")}</Text>
          </Pressable>
        </View>
      ) : document ? (
        <AgentSourceDocumentPresentation
          request={request}
          document={document}
          busy={downloading}
          pdfUri={pdfUri}
          pdfState={pdfState}
          extractedText={extractedText}
          extractedState={extractedState}
          annotations={annotations}
          preferExtractedText={preferExtractedText}
          extractedOverrideText={extractedOverrideText}
          extractedOverrideState={extractedOverrideState}
          onShowExtractedText={onShowExtractedText}
          onDownload={onDownload}
          copy={copy}
        />
      ) : (
        <Text className="text-xs leading-5 text-muted-foreground">{copy.unsupported}</Text>
      )}
      {currentNotice ? (
        <Text className="mt-2 text-[11px] leading-4 text-warning">
          {currentNotice === "sharing_unavailable"
            ? t("sourceShareUnavailable")
            : t("sourceDownloadFailed")}
        </Text>
      ) : null}
    </View>
  );
}
