import * as React from "react";
import { View } from "react-native";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { usePlatformI18n } from "@/lib/i18n";
import { exactNumber } from "../model";

export interface DistributionRow {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

/** A titled card used by every overview panel. */
export function OverviewPanel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Status and plan distributions as labelled proportion bars. */
export function DistributionRows({
  rows,
  emptyLabel,
  valueLabel,
}: {
  rows: readonly DistributionRow[];
  emptyLabel: string;
  valueLabel: string;
}): React.JSX.Element {
  const { locale } = usePlatformI18n();
  if (rows.length === 0) {
    return <Text className="py-4 text-center text-sm text-muted-foreground">{emptyLabel}</Text>;
  }
  const max = rows.reduce((highest, row) => Math.max(highest, row.value), 0);
  return (
    <View className="gap-3">
      {rows.map((row) => (
        <View key={row.key} className="gap-1">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="min-w-0 flex-1 text-sm text-muted-foreground" numberOfLines={1}>
              {row.label}
            </Text>
            <Text className="text-sm font-medium tabular-nums">
              {exactNumber(row.value, locale)} {valueLabel}
            </Text>
          </View>
          <View className="h-1.5 overflow-hidden rounded-full bg-muted">
            <View
              className="h-full rounded-full bg-primary"
              style={{ width: `${max > 0 ? Math.round((row.value / max) * 100) : 0}%` }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
