import * as React from "react";
import { Pressable, View } from "react-native";
import { formatRetrievalDate } from "@repo/contracts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import type { SourceServedAs } from "../document-viewer";
import type {
  DocumentVersionsState,
  SourceDocumentNotice,
  SourceDocumentOpenRequest,
  SourceDocumentReadState,
} from "../use-source-document";
import { viewerCopy } from "../viewer-copy";
import { AgentSourceDocumentBody } from "./agent-source-document-body";
import { AgentVersionsPanel } from "./agent-versions-panel";

/**
 * The one document viewer every mobile source row deep-links into.
 *
 * The header carries the evidence metadata and the served file's identity; the
 * body owns the read states, the document and its downloads. A PDF is not
 * buffered because the native surface has no PDF renderer, so it offers the
 * authenticated download instead. The archived versions sit below the
 * document. The dialog is a pure view: the workflow is in `use-source-document`.
 */
export function AgentSourceDocumentViewer({
  request,
  documentState,
  versions,
  downloadingChunkId,
  notice,
  onClose,
  onRetryDocument,
  onDownload,
}: {
  request: SourceDocumentOpenRequest | null;
  documentState: SourceDocumentReadState | null;
  versions: DocumentVersionsState;
  downloadingChunkId: string | null;
  notice: SourceDocumentNotice | null;
  onClose: () => void;
  onRetryDocument: () => void;
  onDownload: (chunkId: string, variant?: SourceServedAs) => void;
}): React.JSX.Element {
  const { locale } = usePlatformI18n();
  const t = useTranslations("agent");
  const common = useTranslations("common");
  const copy = viewerCopy(locale);
  const document = documentState?.status === "ready" ? documentState.document : null;

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        accessibilityLabel={request?.sourceName || copy.document}
        className="max-h-[85%]"
      >
        <DialogHeader>
          <DialogTitle numberOfLines={2}>
            {request?.title || request?.sourceName || copy.document}
          </DialogTitle>
          {request?.sourceName && request.title ? (
            <DialogDescription numberOfLines={1}>{request.sourceName}</DialogDescription>
          ) : null}
          {request ? (
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              <Text className="text-[11px] text-muted-foreground">
                {t("sourceAuthority", {
                  level: request.authorityLevel,
                  label: request.authorityLabel,
                })}
              </Text>
              {request.publicationDate ? (
                <Text className="text-[11px] text-muted-foreground">
                  {t("sourcePublished", { date: formatRetrievalDate(request.publicationDate) })}
                </Text>
              ) : null}
              {request.collectedAt ? (
                <Text className="text-[11px] text-muted-foreground">
                  {t("sourceCollected", { date: formatRetrievalDate(request.collectedAt) })}
                </Text>
              ) : null}
            </View>
          ) : null}
          {document?.fileName ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text
                numberOfLines={1}
                style={{ writingDirection: "auto" }}
                className="shrink text-xs text-muted-foreground"
              >
                {document.fileName}
              </Text>
              <Text className="text-[11px] text-muted-foreground">
                {document.servedAs === "extracted"
                  ? copy.extractedLabel
                  : document.servedAs === "unknown"
                    ? copy.unknownLabel
                    : copy.originalLabel}
              </Text>
            </View>
          ) : null}
        </DialogHeader>
        <AgentSourceDocumentBody
          request={request}
          documentState={documentState}
          downloadingChunkId={downloadingChunkId}
          notice={notice}
          onRetryDocument={onRetryDocument}
          onDownload={onDownload}
        />
        <AgentVersionsPanel versions={versions} />
        <DialogFooter className="mt-3">
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            className="min-h-11 items-center justify-center rounded-md border border-border px-4 active:opacity-70"
          >
            <Text className="text-sm font-medium text-foreground">{common("close")}</Text>
          </Pressable>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
