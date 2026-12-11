import type * as React from "react";
import { View } from "react-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { InvoiceView } from "../model";
import { formatBillingInvoiceStatus } from "../status-labels";
import { formatBillingInvoiceAmount } from "@/lib/billing-money";
import type { NamespaceTranslate } from "@/lib/i18n";
export function InvoicesCard({
  invoices,
  isPending,
  readError,
  locale,
  t,
}: {
  invoices: readonly InvoiceView[];
  isPending: boolean;
  readError: Error | null;
  locale: string;
  t: NamespaceTranslate<"billing">;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("invoices")}</CardTitle>
        <CardDescription>{t("invoiceDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <View className="divide-y divide-border/70">
            {[0, 1].map((index) => (
              <View
                key={index}
                className="flex-row items-center justify-between gap-3 py-3 first:pt-0"
              >
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-6 w-16 rounded-full" />
              </View>
            ))}
          </View>
        ) : invoices.length === 0 ? (
          readError ? null : (
            <View className="rounded-xl border border-dashed border-border px-4 py-5">
              <Text className="text-sm font-medium text-foreground">{t("noInvoices")}</Text>
              <Text className="mt-1 text-sm leading-6 text-muted-foreground">
                {t("noInvoicesDescription")}
              </Text>
            </View>
          )
        ) : (
          <View className="divide-y divide-border/70">
            {invoices.map((item) => (
              <View
                key={item.id}
                className="flex-row items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
                  {item.provider} · {formatBillingInvoiceAmount(item, locale)}
                </Text>
                <Badge variant={item.paid ? "secondary" : "destructive"}>
                  <Text className="text-xs">{formatBillingInvoiceStatus(item.status, t)}</Text>
                </Badge>
              </View>
            ))}
          </View>
        )}
      </CardContent>
    </Card>
  );
}
