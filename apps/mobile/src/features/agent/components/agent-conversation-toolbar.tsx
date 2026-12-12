import * as React from "react";
import { View } from "react-native";
import { History, Plus } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/**
 * The conversation actions above the share bar: open the history dialog, or
 * start a new question. Pure presentation; the workflow callbacks stay with
 * the view that owns the dialog state.
 */
export function AgentConversationToolbar({
  t,
  onHistoryPress,
  onNewConversation,
}: {
  t: NamespaceTranslate<"agent">;
  onHistoryPress(): void;
  onNewConversation(): void;
}): React.JSX.Element {
  const historyIconColor = useResolveClassNames("text-foreground").color;
  const plusIconColor = useResolveClassNames("text-primary-foreground").color;
  return (
    <View className="flex-row gap-2 border-b border-border px-4 py-2.5">
      <Button
        variant="outline"
        accessibilityLabel={t("conversationHistory")}
        onPress={onHistoryPress}
        className="h-11 rounded-xl px-4"
      >
        <History size={18} strokeWidth={1.75} color={historyIconColor} />
        <Text>{t("conversationHistory")}</Text>
      </Button>
      <Button
        accessibilityLabel={t("newQuestion")}
        onPress={onNewConversation}
        className="h-11 flex-1 rounded-xl"
      >
        <Plus size={16} strokeWidth={2} color={plusIconColor} />
        <Text>{t("newQuestion")}</Text>
      </Button>
    </View>
  );
}
