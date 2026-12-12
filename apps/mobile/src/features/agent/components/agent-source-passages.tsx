import * as React from "react";
import { Pressable, View } from "react-native";
import type { AgentEvidenceDocument } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSourceDocumentActions } from "./source-document-context";
import { AgentSourceRow } from "./agent-source-row";
import { documentActionGroups } from "../source-groups";

/**
 * The retrieved passages of one mobile answer, behind a disclosure.
 *
 * The evidence panel is an audit view, not the answer: a turn with several
 * searches can carry dozens of passages and push the conversation away. The
 * parent keeps the summary and the conflicts visible; this component owns the
 * passage rows and their open/closed state.
 */
export function AgentSourcePassages({
  documents,
}: {
  documents: readonly AgentEvidenceDocument[];
}): React.JSX.Element | null {
  const t = useTranslations("agent");
  const sourceDocument = useSourceDocumentActions();
  const actionGroups = React.useMemo(() => documentActionGroups(documents), [documents]);
  const [expanded, setExpanded] = React.useState(false);
  const { direction } = usePlatformI18n();

  if (documents.length === 0) return null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((open) => !open)}
        className="mt-2 min-h-11 flex-row items-center gap-1.5 self-start rounded-lg border border-border/70 px-2.5 py-1.5 active:bg-secondary/60"
      >
        <View
          accessible={false}
          className={cn(
            "size-2 border-b-2 border-e-2 border-muted-foreground",
            expanded
              ? direction === "rtl"
                ? "rotate-[135deg]"
                : "rotate-[225deg]"
              : direction === "rtl"
                ? "-rotate-45"
                : "rotate-45",
          )}
        />
        <Text className="text-xs font-medium text-foreground">
          {expanded ? t("sourceHide") : t("sourceShow", { count: documents.length })}
        </Text>
      </Pressable>
      {expanded ? (
        <View className="mt-2 divide-y divide-border/70 border-y border-border/70">
          {documents.map((document, index) => {
            const group = actionGroups.get(document.chunkId);
            return (
              <AgentSourceRow
                key={document.chunkId}
                document={document}
                index={index}
                t={t}
                documentActions={
                  group
                    ? {
                        chunkId: group.chunkId,
                        passageChunkId: document.chunkId,
                        sourceUrl: group.sourceUrl,
                        downloading: sourceDocument?.downloadingChunkId === group.chunkId,
                        notice:
                          sourceDocument?.notice?.chunkId === group.chunkId
                            ? sourceDocument.notice.kind
                            : null,
                        onDownload: (chunkId: string) => sourceDocument?.download(chunkId),
                        onOpen: () =>
                          sourceDocument?.open({
                            chunkId: document.chunkId,
                            passage: document.content,
                            title: document.title,
                            sourceName: document.sourceName,
                            authorityLevel: document.authorityLevel,
                            authorityLabel: document.authorityLabel,
                            publicationDate: document.publicationDate,
                            collectedAt: document.collectedAt,
                          }),
                      }
                    : null
                }
              />
            );
          })}
        </View>
      ) : null}
    </>
  );
}
