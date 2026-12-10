import type * as React from "react";
import { Linking, Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/** Opens a source only when it is a web link; any other scheme stays inert data. */
export function openExternalSource(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * Document-level controls, carried by the first passage of one source document.
 *
 * Retrieval returns several passages per document, so the open and download
 * actions are grouped by document instead of repeated on every passage.
 */
export interface AgentSourceDocumentActions {
  readonly chunkId: string;
  readonly sourceUrl: string | null;
  readonly downloading: boolean;
  readonly notice: "failed" | "sharing_unavailable" | null;
  readonly onDownload: (chunkId: string) => void;
}

/**
 * The open/download row for one unique source document.
 *
 * A document with no external URL shows no dead "Open source" control, and the
 * notice is a real absence (a failed transfer or an unavailable share sheet),
 * never a success message: the share sheet is the success feedback.
 */
export function AgentSourceDocumentActionRow({
  actions,
  t,
}: {
  actions: AgentSourceDocumentActions;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <>
      <View className="mt-1.5 flex-row flex-wrap items-center gap-x-4">
        {actions.sourceUrl ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => openExternalSource(actions.sourceUrl!)}
            className="min-h-9 justify-center active:opacity-70"
          >
            <Text className="text-[11px] font-medium text-primary">{t("openSource")}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{
            busy: actions.downloading,
            disabled: actions.downloading,
          }}
          disabled={actions.downloading}
          onPress={() => actions.onDownload(actions.chunkId)}
          className="min-h-9 justify-center active:opacity-70"
        >
          <Text className="text-[11px] font-medium text-primary">
            {actions.downloading ? t("sourceDownloading") : t("sourceDownload")}
          </Text>
        </Pressable>
      </View>
      {actions.notice ? (
        <Text
          style={{ writingDirection: "auto" }}
          className="mt-1 text-[11px] leading-4 text-warning"
        >
          {actions.notice === "sharing_unavailable"
            ? t("sourceShareUnavailable")
            : t("sourceDownloadFailed")}
        </Text>
      ) : null}
    </>
  );
}
