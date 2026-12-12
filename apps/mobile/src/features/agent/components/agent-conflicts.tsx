import * as React from "react";
import { View } from "react-native";
import type { RetrievalWireOverlap } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { CONFLICT_TYPE_KEYS } from "./agent-source-conflicts";

/**
 * Where two sources disagree, on the mobile surface.
 *
 * Mirrors the web block: both sources, which one the authority policy retains,
 * and the values that differ. The preferred chunk is the service's decision,
 * not this component's. On a same-level tie that id is null and no source is
 * retained: the tied sources are labelled as tied, never as a winner.
 */
export function AgentConflicts({
  overlaps,
  t,
}: {
  overlaps: readonly RetrievalWireOverlap[];
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  if (overlaps.length === 0) return null;
  return (
    <View className="mt-3 gap-2">
      {overlaps.map((overlap) => (
        <View
          key={`${overlap.preferredChunkId ?? overlap.tiedChunkIds.join("|")}:${[...overlap.sectionCodes].sort().join(",")}`}
          className="rounded-2xl border border-warning/30 bg-warning/5 px-3 py-2"
        >
          <Text className="text-[13px] font-semibold text-warning">{t("sourceConflictTitle")}</Text>
          <Text className="mt-1 text-[12px] font-medium text-foreground">
            {t(CONFLICT_TYPE_KEYS[overlap.conflictType])}
          </Text>
          {overlap.entries.map((entry) => (
            <Text key={entry.chunkId} className="mt-1 text-[12px] leading-5 text-foreground">
              {entry.sourceName} · {t("sourceConflictAuthority", { level: entry.authorityLevel })} ·{" "}
              {overlap.preferredChunkId === null
                ? overlap.tiedChunkIds.includes(entry.chunkId)
                  ? t("sourceConflictTied")
                  : t("sourceConflictFlagged")
                : entry.chunkId === overlap.preferredChunkId
                  ? t("sourceConflictRetained")
                  : t("sourceConflictFlagged")}
            </Text>
          ))}
          {overlap.numericDivergence.length > 0 ? (
            <Text className="mt-1 text-[12px] leading-5 text-muted-foreground">
              {t("sourceConflictValues")}: {overlap.numericDivergence.join(", ")}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}
