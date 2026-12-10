import * as React from "react";
import { Pressable, View } from "react-native";
import type { AgentEvidenceConflict, AgentEvidenceDocument } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { useSourceDocumentActions } from "./source-document-context";
import { AgentSourceConflicts } from "./agent-source-conflicts";
import { openExternalSource } from "./agent-source-document-actions";
import { AgentSourceProvenance } from "./agent-source-provenance";
import { AgentSourceRow } from "./agent-source-row";
import { documentActionGroups } from "../source-groups";

/**
 * The passages a mobile answer was built from.
 *
 * Every row is a retrieved chunk, not a link the model typed: the exact text,
 * the source, its authority level, the publication date the regulator stated,
 * the collection date, and whether the finished answer actually cited it. A
 * measured overlap between sources is shown above the list with the rule that
 * resolved it, so a reader can see why one source led. Links the answer cites
 * that no passage already covers are listed after the passages.
 */
export function AgentSources({
  documents,
  conflicts,
  sources,
  graphBuildId,
  thesaurusEdition,
  t,
}: {
  documents: readonly AgentEvidenceDocument[];
  conflicts: readonly AgentEvidenceConflict[];
  sources: readonly { label: string; url: string; host: string }[];
  graphBuildId: string | null;
  thesaurusEdition: string | null;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const sourceDocument = useSourceDocumentActions();
  const actionGroups = React.useMemo(() => documentActionGroups(documents), [documents]);
  const citedCount = documents.filter((document) => document.cited).length;
  const documentUrls = new Set(
    documents.flatMap((document) => (document.sourceUrl ? [document.sourceUrl] : [])),
  );
  const extraLinks = sources.filter((source) => !documentUrls.has(source.url));

  if (documents.length === 0 && extraLinks.length === 0) {
    return (
      <View className="mt-4 rounded-2xl border border-warning/30 bg-warning/5 px-3 py-3">
        <Text className="text-xs leading-5 text-muted-foreground">{t("noSources")}</Text>
      </View>
    );
  }

  return (
    <View className="mt-4">
      <AgentSourceConflicts conflicts={conflicts} t={t} />
      <Text className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {t("sources")} · {documents.length}
      </Text>
      {documents.length > 0 ? (
        <Text className="mt-1 text-xs text-muted-foreground">
          {t("evidenceCitedCount", { cited: citedCount, total: documents.length })}
        </Text>
      ) : null}
      <AgentSourceProvenance
        graphBuildId={graphBuildId}
        thesaurusEdition={thesaurusEdition}
        t={t}
      />
      <View className="mt-2 gap-2">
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
                      sourceUrl: group.sourceUrl,
                      downloading: sourceDocument?.downloadingChunkId === group.chunkId,
                      notice:
                        sourceDocument?.notice?.chunkId === group.chunkId
                          ? sourceDocument.notice.kind
                          : null,
                      onDownload: (chunkId: string) => sourceDocument?.download(chunkId),
                    }
                  : null
              }
            />
          );
        })}
      </View>
      {extraLinks.length > 0 ? (
        <View className="mt-3 gap-2">
          {extraLinks.map((source) => (
            <Pressable
              key={source.url}
              accessibilityRole="link"
              accessibilityLabel={t("openSource") + ": " + source.label}
              onPress={() => openExternalSource(source.url)}
              className="rounded-2xl border border-border bg-card px-3 py-3 active:opacity-70"
            >
              <Text numberOfLines={1} className="text-sm font-medium text-foreground">
                {source.label}
              </Text>
              <Text numberOfLines={1} className="text-xs text-muted-foreground">
                {source.host}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
