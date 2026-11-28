import * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";

/** One headline number with its label and an optional supporting line. */
export function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}): React.JSX.Element {
  return (
    <View className="min-w-0 flex-1 basis-[45%] gap-1 rounded-[14px] border border-border bg-card p-4">
      <Text className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </Text>
      <Text className="text-xl font-semibold tabular-nums" numberOfLines={1}>
        {value}
      </Text>
      {hint ? (
        <Text className="text-xs text-muted-foreground" numberOfLines={2}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
