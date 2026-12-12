import * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { formatManualAmount, formatManualDateTime } from "../model";
import type { ManualPayment, PaymentReviewState } from "../types";
import { ManualReviewDecision } from "./review-decision";

export function ManualReviewRowView({
  item,
  state,
  receipt,
}: {
  readonly item: ManualPayment;
  readonly state: PaymentReviewState;
  readonly receipt: React.ReactNode;
}): React.JSX.Element {
  const t = useTranslations("billing");
  const locale = usePlatformI18n().locale;
  const { resolved, decision, choose } = state;
  const amount = formatManualAmount(item.amountMinor, locale);
  const status = resolved ?? item.status;
  return (
    <View className="gap-4 py-5 first:pt-0 last:pb-0">
      <View className="flex-row flex-wrap items-start justify-between gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-medium tabular-nums">{amount}</Text>
          <Text className="text-sm text-muted-foreground">
            {t("manualAccount")}: {item.ownerEmail ?? item.ownerId}
          </Text>
          <Text className="text-sm text-muted-foreground">
            {item.method} · {formatManualDateTime(item.createdAt, locale)}
          </Text>
          {item.reference ? (
            <Text className="text-sm">
              {t("manualReference")}: {item.reference}
            </Text>
          ) : null}
        </View>
        <Badge variant="outline">
          <Text>
            {status === "approved"
              ? t("manualApproved")
              : status === "rejected"
                ? t("manualRejected")
                : t("manualPending")}
          </Text>
        </Badge>
      </View>
      {receipt}
      {resolved ? (
        <Text accessibilityRole="alert" className="text-sm">
          {t("manualReviewSaved")}
        </Text>
      ) : decision ? (
        <ManualReviewDecision state={state} amount={amount} />
      ) : (
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm" onPress={() => choose("approved")}>
            <Text>{t("manualApprove")}</Text>
          </Button>
          <Button size="sm" variant="outline" onPress={() => choose("rejected")}>
            <Text>{t("manualReject")}</Text>
          </Button>
        </View>
      )}
    </View>
  );
}
