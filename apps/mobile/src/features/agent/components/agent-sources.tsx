import * as React from "react";
import { View } from "react-native";
import type { AgentEvidence } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { AgentSourceConflicts } from "./agent-source-conflicts";
import { AgentSourceRow } from "./agent-source-row";

/**
 * The passages a mobile answer was built from.
 *
 * Every row is a retrieved chunk, not a link the model typed: the exact text,
 * the source, its authority level, the publication date the regulator stated,
 * the collection date, and whether the finished answer actually cited it. A
 * measured overlap between sources is shown above the list with the rule that
 * resolved it, so a reader can see why one source led.
 */
export function AgentSources({
  evidence,
  t,
}: {
  evidence: AgentEvidence | null;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  if (!evidence) return null;
  const documents = evidence.documents;
  if (documents.length === 0) {
    return (
      <View className="mt-4 rounded-2xl border border-warning/30 bg-warning/5 px-3 py-3">
        <Text className="text-xs leading-5 text-muted-foreground">{t("noSources")}</Text>
      </View>
    );
  }
  const citedCount = documents.filter((document) => document.cited).length;

  return (
    <View className="mt-4">
      <AgentSourceConflicts conflicts={evidence.conflicts} t={t} />
      <Text className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {t("sources")} · {documents.length}
      </Text>
      <Text className="mt-1 text-xs text-muted-foreground">
        {t("evidenceCitedCount", { cited: citedCount, total: documents.length })}
      </Text>
      <View className="mt-2 gap-2">
        {documents.map((document, index) => (
          <AgentSourceRow key={document.chunkId} document={document} index={index} t={t} />
        ))}
      </View>
    </View>
  );
}
