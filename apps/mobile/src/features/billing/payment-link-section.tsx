import * as React from "react";
import { PaymentLinkFormView } from "./components/payment-link-form";
import { usePaymentLinkForm } from "./use-payment-link-form";
import type { PlanView } from "./model";
import type { BillingAction } from "./mutations";
import { useTranslations } from "@/lib/i18n";
export function PaymentLinkSection({
  provider,
  disabled,
  submit,
  plan,
}: {
  provider: "chargily";
  disabled: boolean;
  submit(input: BillingAction): Promise<void>;
  plan: PlanView | null;
}): React.JSX.Element {
  const t = useTranslations("billing");
  const planId = plan?.id ?? "";
  const price = plan?.prices.find((entry) => entry.provider === provider);
  const form = usePaymentLinkForm(provider, submit, {
    defaultName: t("defaultLinkName"),
    required: t("paymentLinkRequired"),
    completed: t("paymentReceived"),
    planId,
  });
  return (
    <PaymentLinkFormView
      form={form}
      disabled={disabled || !planId}
      nameLabel={t("paymentLinkName")}
      planLabel={t("plan")}
      planName={plan?.name ?? t("choosePlan")}
      planPrice={price ? `${(price.amountMinor / 100).toFixed(2)} ${price.currency}` : null}
      submitLabel={t("createPaymentLink")}
    />
  );
}
