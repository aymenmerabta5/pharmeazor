import * as React from "react";
import { View } from "react-native";
import type { AgentConflictType, AgentEvidenceConflict } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/** The localized label of each conflict rule, shared by every conflict view. */
export const CONFLICT_TYPE_KEYS: Readonly<
  Record<
    AgentConflictType,
    | "conflictAuthority"
    | "conflictComplementary"
    | "conflictFreshness"
    | "conflictNumeric"
    | "conflictOpinion"
  >
> = {
  authority: "conflictAuthority",
  complementary: "conflictComplementary",
  freshness: "conflictFreshness",
  numeric: "conflictNumeric",
  opinion: "conflictOpinion",
};

/**
 * The measured overlaps between the passages behind one answer, on mobile.
 *
 * The application classified each overlap before the model saw it, so the
 * banner names the rule that decided it instead of presenting a disagreement
 * the reader has to adjudicate alone.
 */
export function AgentSourceConflicts({
  conflicts,
  t,
}: {
  conflicts: readonly AgentEvidenceConflict[];
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  if (conflicts.length === 0) return null;
  return (
    <View className="mb-3 rounded-2xl border border-warning/30 bg-warning/5 px-3 py-3">
      <Text className="text-xs font-semibold text-foreground">{t("sourceConflictTitle")}</Text>
      <View className="mt-2 gap-2">
        {conflicts.map((conflict) => (
          <View key={conflict.key}>
            <Text className="text-xs font-medium leading-5 text-foreground">
              {t(CONFLICT_TYPE_KEYS[conflict.conflictType])}
            </Text>
            <Text className="text-xs leading-5 text-muted-foreground">
              {conflict.sectionCodes.join(", ")}
              {" · "}
              {conflict.preferredChunkId === null || conflict.preferredSourceName === null
                ? t("sourceConflictTied")
                : t("sourceConflictBody", {
                    source: conflict.preferredSourceName,
                    level: conflict.preferredAuthorityLevel,
                  })}
            </Text>
            {conflict.numericDivergence.length > 0 ? (
              <Text className="text-xs leading-5 text-muted-foreground">
                {conflict.numericDivergence.join(", ")}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}
