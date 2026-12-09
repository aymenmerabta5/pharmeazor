import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/**
 * The Thesaurus listed no interaction for this pair.
 *
 * This block exists so "not listed" is never rendered as a clearance: the
 * server-rendered absence notice is mandatory, and the component has no success
 * tone to fall back on.
 */
export function AgentInteractionAbsence({
  props,
}: {
  props: { a: string; b: string | null; absenceNotice: string; disclaimer: string };
}): React.JSX.Element {
  const t = useTranslations("agent");
  const pair = props.b
    ? t("interactionPair", { a: props.a, b: props.b })
    : t("interactionSingle", { a: props.a });

  return (
    <View className="rounded-2xl border border-border bg-muted/40 px-3 py-3">
      <Text className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {t("interactionAbsenceTitle")}
      </Text>
      <Text className="mt-1 text-sm font-medium text-foreground">{pair}</Text>
      <Text className="mt-2 text-xs leading-5 text-muted-foreground">{props.absenceNotice}</Text>
      <Text className="mt-1 text-xs leading-5 text-muted-foreground">{props.disclaimer}</Text>
    </View>
  );
}
