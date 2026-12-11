import type * as React from "react";
import { Linking, Pressable, View } from "react-native";
import type { AgentEvidenceInteractionRow } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function openSource(url: string): void {
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * The ANSM Thesaurus rows behind an interaction answer.
 *
 * The level, its rank and the risk text are the tool's values, not a
 * paraphrase. The absence notice stays attached even when rows exist, because
 * a listed interaction does not clear the pair either.
 */
export function AgentInteractionAlert({
  props,
}: {
  props: {
    a: string;
    b: string | null;
    interactions: readonly AgentEvidenceInteractionRow[];
    total: number;
    truncated: boolean;
    disclaimer: string;
    absenceNotice: string;
  };
}): React.JSX.Element {
  const t = useTranslations("agent");
  const pair = props.b
    ? t("interactionPair", { a: props.a, b: props.b })
    : t("interactionSingle", { a: props.a });

  return (
    <View className="rounded-2xl border border-warning/40 bg-warning/5 px-3 py-3">
      <Text className="text-[11px] font-semibold uppercase tracking-[0.14em] text-warning">
        {t("interactionTitle")}
      </Text>
      <Text className="mt-1 text-sm font-medium text-foreground">{pair}</Text>
      <View className="mt-3 gap-3">
        {props.interactions.map((row) => (
          <View
            key={row.pairKey}
            className="border-t border-warning/20 pt-3 first:border-t-0 first:pt-0"
          >
            <View className="flex-row flex-wrap items-center gap-2">
              <Badge variant={row.severityRank <= 2 ? "destructive" : "outline"}>
                {t("interactionLevel", { rank: row.severityRank, label: row.severity })}
              </Badge>
              {row.severityLabels.length > 1 ? (
                <Text className="text-xs text-muted-foreground">
                  {row.severityLabels.slice(1).join(" · ")}
                </Text>
              ) : null}
            </View>
            {row.riskText ? (
              <Text className="mt-1.5 text-sm leading-6 text-foreground/90">{row.riskText}</Text>
            ) : null}
            <View className="mt-1">
              {isHttpUrl(row.sourceUrl) ? (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => openSource(row.sourceUrl)}
                  className="min-h-11 justify-center self-start active:opacity-70"
                >
                  <Text className="text-[11px] text-muted-foreground underline">
                    {t("interactionSource", { id: row.sourceId })}
                  </Text>
                </Pressable>
              ) : (
                <Text className="text-[11px] text-muted-foreground">
                  {t("interactionSource", { id: row.sourceId })}
                </Text>
              )}
              <Text className="text-[11px] text-muted-foreground">
                {t("interactionEdition", { edition: row.edition })}
                {row.sourcePages.length > 0 ? ` · p. ${row.sourcePages.join(", ")}` : ""}
              </Text>
            </View>
          </View>
        ))}
      </View>
      {props.truncated ? (
        <Text className="mt-2 text-xs text-muted-foreground">
          {t("interactionCount", { total: props.total })}
        </Text>
      ) : null}
      {props.absenceNotice ? (
        <Text className="mt-2 text-xs leading-5 text-muted-foreground">{props.absenceNotice}</Text>
      ) : null}
      <Text className="mt-1 text-xs leading-5 text-muted-foreground">{props.disclaimer}</Text>
    </View>
  );
}
