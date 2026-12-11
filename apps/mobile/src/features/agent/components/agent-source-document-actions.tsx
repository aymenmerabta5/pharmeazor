import type * as React from "react";
import { Linking, Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { SourceServedAs } from "../document-viewer";

/** Opens a source only when it is a web link; any other scheme stays inert data. */
export function openExternalSource(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * Document-level controls, reachable from every passage of one source document.
 *
 * Retrieval returns several passages per document, so the external link and
 * the download are carried once (on the group's representative passage), while
 * opening the viewer is available on every passage: it deep-links to the exact
 * passage the reader clicked.
 */
export interface AgentSourceDocumentActions {
  /** The representative passage that carries the document-level link and download. */
  readonly chunkId: string;
  /** This row's passage. */
  readonly passageChunkId: string;
  readonly sourceUrl: string | null;
  readonly downloading: boolean;
  readonly notice: "failed" | "sharing_unavailable" | null;
  readonly onDownload: (chunkId: string, variant?: SourceServedAs) => void;
  readonly onOpen: () => void;
}

/**
 * The view/open/download row for one source document passage.
 *
 * A document with no external URL shows no dead "Open source" control, and the
 * notice is a real absence (a failed transfer or an unavailable share sheet),
 * never a success message: the share sheet is the success feedback.
 */
export function AgentSourceDocumentActionRow({
  actions,
  t,
  copy,
}: {
  actions: AgentSourceDocumentActions;
  t: NamespaceTranslate<"agent">;
  copy: { readonly viewDocument: string };
}): React.JSX.Element {
  const representative = actions.chunkId === actions.passageChunkId;
  return (
    <>
      <View className="mt-1.5 flex-row flex-wrap items-center gap-x-4">
        {representative && actions.sourceUrl ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => openExternalSource(actions.sourceUrl!)}
            className="min-h-11 justify-center active:opacity-70"
          >
            <Text className="text-[11px] font-medium text-primary">{t("openSource")}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={actions.onOpen}
          className="min-h-11 justify-center active:opacity-70"
        >
          <Text className="text-[11px] font-medium text-primary">{copy.viewDocument}</Text>
        </Pressable>
        {representative ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{
              busy: actions.downloading,
              disabled: actions.downloading,
            }}
            disabled={actions.downloading}
            onPress={() => actions.onDownload(actions.chunkId)}
            className="min-h-11 justify-center active:opacity-70"
          >
            <Text className="text-[11px] font-medium text-primary">
              {actions.downloading ? t("sourceDownloading") : t("sourceDownload")}
            </Text>
          </Pressable>
        ) : null}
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
