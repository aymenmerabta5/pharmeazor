import * as React from "react";
import { View } from "react-native";
import type { AgentEvidenceRelation } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

const KIND_ORDER: Readonly<Record<AgentEvidenceRelation["kind"], number>> = {
  graph_edge: 0,
  interaction: 1,
  source_overlap: 2,
};

/**
 * The directed relations behind an answer: validated graph edges first, then
 * deterministic interaction rows, then measured source overlaps.
 *
 * Every row names both endpoints and the relation type, so the trace states
 * what connects what instead of only counting overlaps. Nothing here is
 * interpreted: the labels and types are the ones the evidence tools returned.
 */
export function AgentTraceRelations({
  relations,
  t,
}: {
  relations: readonly AgentEvidenceRelation[];
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  if (relations.length === 0) return null;
  const ordered = [...relations].sort(
    (left, right) => KIND_ORDER[left.kind] - KIND_ORDER[right.kind],
  );
  const label =
    ordered.length === 1 ? t("traceRelationOne") : t("traceRelations", { count: ordered.length });

  return (
    <View className="mt-3 border-t border-border/60 pt-3">
      <Text className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </Text>
      <View className="mt-2 gap-1.5">
        {ordered.map((relation) => (
          <View
            key={relation.key}
            className="rounded-md border border-border/60 bg-card/50 px-2.5 py-2"
          >
            <Text className="text-xs leading-5 text-foreground/85">
              <Text className="font-medium">{relation.fromLabel}</Text>
              <Text className="text-muted-foreground">
                {relation.direction === "reverse" ? " ↩ " : " → "}
              </Text>
              <Text className="font-mono text-[11px] text-primary">{relation.type}</Text>
              <Text className="text-muted-foreground">{" → "}</Text>
              <Text className="font-medium">{relation.toLabel}</Text>
            </Text>
            {relation.detail ? (
              <Text className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                {relation.detail}
              </Text>
            ) : null}
            {relation.sourceName ? (
              <Text className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                {relation.sourceName}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}
