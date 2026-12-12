import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { usePlatformI18n } from "@/lib/i18n";
import { answerWithheldCopy } from "../answer-withheld-copy";

/**
 * The prose-fallback placeholder for a blocked answer.
 *
 * The fallback path shows this instead of the streamed Markdown whenever the
 * evidence carries a grounding block, so a rejected spec can never resurrect
 * the answer body the spec path withholds. It renders only when the safety
 * spec - which already carries this placeholder - did not.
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
