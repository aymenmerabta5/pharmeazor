import * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { sourceDocumentPresentation, type SourceServedAs } from "../document-viewer";
import type {
  SourceDocumentNotice,
  SourceDocumentOpenRequest,
  SourceDocumentReadState,
} from "../use-source-document";
import { viewerCopy } from "../viewer-copy";
import { AgentSourceDocumentDownloads } from "./agent-source-document-download";
import { AgentSourceDocumentText } from "./agent-source-document-text";

/**
 * The viewer's content: the explicit read states, the served document and the
 * downloads named after what they serve.
 *
 * The original is the primary experience. Text is shown in place; a PDF is a
 * download state because the native surface has no PDF renderer; any other type
 * says so. The extracted Markdown is only a fallback and is always flagged.
 */
export function AgentSourceDocumentBody({
  request,
  documentState,
  downloadingChunkId,
  notice,
  onRetryDocument,
  onDownload,
}: {
  request: SourceDocumentOpenRequest | null;
  documentState: SourceDocumentReadState | null;
  downloadingChunkId: string | null;
  notice: SourceDocumentNotice | null;
  onRetryDocument: () => void;
  onDownload: (chunkId: string, variant?: SourceServedAs) => void;
}): React.JSX.Element {
  const { locale } = usePlatformI18n();
  const t = useTranslations("agent");
  const common = useTranslations("common");
  const copy = viewerCopy(locale);
  const document = documentState?.status === "ready" ? documentState.document : null;
  const presentation = document
    ? sourceDocumentPresentation({ kind: document.kind, servedAs: document.servedAs })
    : null;
  const downloading = request !== null && downloadingChunkId === request.chunkId;
  const currentNotice =
    request !== null && notice?.chunkId === request.chunkId ? notice.kind : null;
  const fileName = document?.fileName ?? null;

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
      ) : document && presentation ? (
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
            <AgentSourceDocumentText text={document.text} passage={request?.passage ?? null} />
          ) : presentation.mode === "pdf" ? (
            <View className="gap-2">
              {request?.passage ? (
                <Text
                  numberOfLines={6}
                  style={{ writingDirection: "auto" }}
                  className="rounded-xl border border-border/70 bg-secondary/30 p-3 text-xs leading-5 text-foreground/85"
                >
                  {request.passage}
                </Text>
              ) : null}
              <Text className="text-xs leading-5 text-muted-foreground">{copy.pdfNotice}</Text>
            </View>
          ) : (
            <Text className="text-xs leading-5 text-muted-foreground">{copy.unsupported}</Text>
          )}
          <AgentSourceDocumentDownloads
            presentation={presentation}
            fileName={fileName}
            copy={copy}
            busy={downloading}
            onDownload={(variant) => request && onDownload(request.chunkId, variant)}
          />
        </View>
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
