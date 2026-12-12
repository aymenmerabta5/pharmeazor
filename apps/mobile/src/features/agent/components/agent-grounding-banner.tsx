import * as React from "react";
import { View } from "react-native";
import type { AgentEvidence } from "@repo/contracts";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/**
 * The visible block on a mobile answer that is not grounded.
 *
 * The harness already rejects an answer that cites a passage it never
 * retrieved, and the reasoning path refuses numbers its evidence lacks. This
 * banner is the same rule for the corpus answer a reader is looking at: when a
 * citation is unknown or a number appears in no retrieved passage, the answer
 * is not presented as verified - the caller withholds its body entirely. It
 * never silently drops the finding, because a reader who cannot see the defect
 * cannot judge why the answer was withheld.
 */
export function AgentGroundingBanner({
  evidence,
  t,
}: {
  evidence: AgentEvidence | null;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  if (!evidence) return null;
  const unknown = evidence.unknownCitations;
  const numbers = evidence.unsupportedNumbers;
  if (unknown.length === 0 && numbers.length === 0) return null;

  return (
    <Alert variant="destructive" className="mb-3">
      <AlertTitle>{t("groundingBlockedTitle")}</AlertTitle>
      <View className="gap-1">
        {unknown.length > 0 ? (
          <Text className="text-xs leading-5">
            {t("groundingUnknownCitations", { values: unknown.join(", ") })}
          </Text>
        ) : null}
        {numbers.length > 0 ? (
          <Text className="text-xs leading-5">
            {t("groundingUnsupportedNumbers", { values: numbers.join(", ") })}
          </Text>
        ) : null}
      </View>
    </Alert>
  );
}
