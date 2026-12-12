import * as React from "react";
import { View } from "react-native";
import { formatRetrievalDate } from "@repo/contracts";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { MobileSourceDocumentView } from "../queries";
import type { SourceDocumentOpenRequest } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";

/**
 * The viewer dialog's header: the requested source's title and evidence
 * metadata, plus the served file's name and form once the read lands.
 */
export function AgentSourceDocumentHeader({
  request,
  document,
  copy,
  t,
}: {
  request: SourceDocumentOpenRequest | null;
  document: MobileSourceDocumentView | null;
  copy: ViewerCopy;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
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
  );
}
