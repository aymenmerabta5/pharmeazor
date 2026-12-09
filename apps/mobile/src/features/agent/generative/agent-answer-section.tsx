import type * as React from "react";
import { View } from "react-native";
import type { AgentUiSectionKey } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

const HEADING_KEYS = {
  answer: "sectionAnswer",
  explanation: "sectionExplanation",
  limits: "sectionLimits",
  sources: "sources",
  body: null,
} as const;

/**
 * One imposed answer part.
 *
 * The heading comes from the surface's catalog, not from the model's label, so
 * the four parts read the same in every answer and every language. The body is
 * data; the mobile surface has no Markdown renderer and shows it verbatim.
 */
export function AgentAnswerSection({
  props,
}: {
  props: { section: AgentUiSectionKey; body: string; streaming: boolean };
}): React.JSX.Element {
  const t = useTranslations("agent");
  const heading = HEADING_KEYS[props.section];
  return (
    <View>
      {heading ? (
        <Text className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {t(heading)}
        </Text>
      ) : null}
      <Text className="text-[15px] leading-6 text-foreground">{props.body}</Text>
    </View>
  );
}
