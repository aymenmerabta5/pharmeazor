import * as React from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { Text } from "@/components/ui/text";
import { relativeHeight, type DatedValue } from "../model";

/** The shared theme chart tokens; React Native cannot resolve `var()` strings. */
export type ChartColorToken = `--chart-${1 | 2 | 3 | 4 | 5}`;

/**
 * A compact vertical bar chart built from plain Views.
 *
 * React Native has no chart library in this app, and a chart of daily counts
 * does not justify adding one. Buckets keep the bar count readable on a phone.
 */
export function OverviewBarChart({
  points,
  colorToken = "--chart-1",
  emptyLabel,
  ariaLabel,
}: {
  points: readonly DatedValue[];
  colorToken?: ChartColorToken;
  emptyLabel: string;
  ariaLabel: string;
}): React.JSX.Element {
  const resolvedColor = useCSSVariable(colorToken);
  const color = typeof resolvedColor === "string" ? resolvedColor : undefined;
  const max = points.reduce((highest, point) => Math.max(highest, point.value), 0);
  if (points.length === 0 || max === 0) {
    return <Text className="py-6 text-center text-sm text-muted-foreground">{emptyLabel}</Text>;
  }
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <View accessibilityRole="image" accessibilityLabel={ariaLabel} className="gap-2">
      <View className="h-28 flex-row items-end gap-[2px]">
        {points.map((point) => (
          <View
            key={point.date}
            accessible
            accessibilityRole="image"
            accessibilityLabel={`${point.label}: ${point.value}`}
            accessibilityValue={{ text: `${point.value}` }}
            className="flex-1 items-center justify-end"
          >
            <View
              className="w-full rounded-t"
              style={{
                backgroundColor: color,
                height: Math.max(2, Math.round((relativeHeight(point.value, max) / 100) * 112)),
              }}
            />
          </View>
        ))}
      </View>
      <View className="flex-row justify-between">
        <Text className="text-[10px] text-muted-foreground">{first?.label ?? ""}</Text>
        <Text className="text-[10px] text-muted-foreground">{last?.label ?? ""}</Text>
      </View>
    </View>
  );
}
