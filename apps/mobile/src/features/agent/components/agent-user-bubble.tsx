import * as React from "react";
import { View } from "react-native";
import { FileText } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import type { ChatMessage } from "../model";

/**
 * One user turn: the staged attachment names above the typed text, in the
 * muted end-aligned pill the conversation list renders for the person.
 */
export const AgentUserBubble = React.memo(function AgentUserBubble({
  message,
}: {
  message: ChatMessage;
}): React.JSX.Element {
  const iconColor = useResolveClassNames("text-muted-foreground").color;
  const attachments = message.attachments ?? [];
  return (
    <View className="max-w-[85%] gap-2 self-end rounded-xl bg-muted px-5 py-3.5">
      {attachments.length > 0 ? (
        <View className="gap-1">
          {attachments.map((attachment, index) => (
            <View key={`${attachment.name}:${index}`} className="flex-row items-center gap-1.5">
              <FileText size={14} color={iconColor} />
              <Text numberOfLines={1} className="shrink text-sm leading-5 text-foreground">
                {attachment.name}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {message.text ? (
        <Text
          style={{ writingDirection: "auto" }}
          className="text-[15px] leading-6 text-foreground"
        >
          {message.text}
        </Text>
      ) : null}
    </View>
  );
});
