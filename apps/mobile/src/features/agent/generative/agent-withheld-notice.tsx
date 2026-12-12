import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { usePlatformI18n } from "@/lib/i18n";
import { answerWithheldCopy } from "../answer-withheld-copy";

/**
 * The placeholder that stands where a blocked answer body would have been.
 *
 * The shared builder emits it next to the grounding alert and no section at
 * all, so there is no answer text to read or copy - only the statement that
 * the answer was withheld. The concrete defect stays in the alert.
 */
export function AgentWithheldNotice(): React.JSX.Element {
  const { locale } = usePlatformI18n();
  return (
    <View className="flex-row items-start gap-2.5 rounded-2xl border border-dashed border-muted-foreground/40 px-3 py-3">
      <View className="min-w-0 flex-1">
        <Text className="text-xs leading-5 text-muted-foreground">
          {answerWithheldCopy(locale)}
        </Text>
      </View>
    </View>
  );
}
