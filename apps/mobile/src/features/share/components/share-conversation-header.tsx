import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import type { ShareCopy } from "../model";

/** The snapshot's title block: the shared-conversation eyebrow, title, and badges. */
export function ShareConversationHeader({
  copy,
  title,
  sharedAt,
}: {
  copy: ShareCopy;
  title: string;
  sharedAt: string | null;
}): React.JSX.Element {
  return (
    <View className="mb-8 gap-2">
      <Text className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {copy.sharedConversation}
      </Text>
      <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
        {title}
      </Text>
      <View className="mt-1 flex-row flex-wrap items-center gap-2">
        <Text className="rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-medium text-foreground">
          {copy.readOnly}
        </Text>
        {sharedAt ? <Text className="text-xs text-muted-foreground">{sharedAt}</Text> : null}
      </View>
    </View>
  );
}
