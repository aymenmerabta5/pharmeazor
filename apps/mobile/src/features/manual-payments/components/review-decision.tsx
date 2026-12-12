import * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { PaymentReviewState } from "../types";

export function ManualReviewDecision({
  state,
  amount,
}: {
  readonly state: PaymentReviewState;
  readonly amount: string;
}): React.JSX.Element {
  const t = useTranslations("billing");
  const { form, decision, error, pending, choose } = state;
  const reasonLabel =
    decision === "rejected" ? t("manualRejectionReason") : t("manualOptionalNote");
  return (
    <View className="gap-3 rounded-lg bg-muted p-4">
      <Text className="text-sm leading-6">
        {decision === "approved" ? t("manualApproveConfirm", { amount }) : t("manualRejectConfirm")}
      </Text>
      <form.Field name="reason">
        {(field) => (
          <View className="gap-2">
            <Label>{reasonLabel}</Label>
            <Input
              value={field.state.value}
              onChangeText={field.handleChange}
              onBlur={field.handleBlur}
              multiline
              maxLength={500}
              editable={!pending}
              accessibilityLabel={reasonLabel}
            />
            {field.state.meta.errors.length > 0 ? (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {t("manualReasonRequired")}
              </Text>
            ) : null}
          </View>
        )}
      </form.Field>
      {error ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant={decision === "rejected" ? "destructive" : "default"}
          size="sm"
          isLoading={pending}
          disabled={pending}
          onPress={() => void form.handleSubmit()}
        >
          <Text>
            {pending
              ? t("manualReviewSaving")
              : decision === "approved"
                ? t("manualConfirmApproval")
                : t("manualConfirmRejection")}
          </Text>
        </Button>
        <Button variant="outline" size="sm" disabled={pending} onPress={() => choose(null)}>
          <Text>{t("manualCancelReview")}</Text>
        </Button>
      </View>
    </View>
  );
}
