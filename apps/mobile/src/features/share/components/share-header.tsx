import type * as React from "react";
import { Pressable, View } from "react-native";
import { ArrowLeft, Leaf } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";

/** The share viewer's slim top bar: the product brand and the way back. */
export function ShareHeader({
  brand,
  backLabel,
  onBack,
}: {
  brand: string;
  backLabel: string;
  onBack: () => void;
}): React.JSX.Element {
  const leafColor = useResolveClassNames("text-primary-foreground").color;
  const backColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <View className="flex-row items-center justify-between border-b border-border/80 px-5 py-3">
      <View className="flex-row items-center gap-2">
        <View className="size-8 items-center justify-center rounded-lg bg-primary">
          <Leaf size={16} strokeWidth={1.85} color={leafColor} />
        </View>
        <Text className="font-semibold text-foreground">{brand}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        onPress={onBack}
        className="min-h-11 flex-row items-center gap-1.5 rounded-md px-2 active:opacity-70"
      >
        <View accessible={false} className="size-4 items-center justify-center rtl:rotate-180">
          <ArrowLeft size={16} color={backColor} />
        </View>
        <Text className="text-sm text-muted-foreground">{backLabel}</Text>
      </Pressable>
    </View>
  );
}
