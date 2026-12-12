import * as React from "react";
import { ManualPaymentCard } from "./components/manual-payment-card";
import { ManualReceiptPreview } from "./receipt-preview";
import { useManualPayments } from "./use-manual-payments";
import { useManualPaymentForm } from "./use-manual-payment-form";
import type { ManualPaymentCopy } from "./types";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";

/**
 * The transfer top-up panel.
 *
 * On the wallet the balance is already the hero, so the embedded panel hides
 * its own copy of the same number and keeps the instructions, the top-up
 * form, and the payment history.
 */
export function ManualMobilePayments({
  showBalance = true,
  copyOverride,
}: {
  showBalance?: boolean;
  copyOverride?: Partial<ManualPaymentCopy>;
} = {}): React.JSX.Element {
  const t = useTranslations("billing");
  const storageT = useTranslations("storage");
  const locale = usePlatformI18n().locale;
  const payments = useManualPayments();
  const form = useManualPaymentForm(payments.summary.data);
  const copy: ManualPaymentCopy = {
    title: t("manualTitle"),
    description: t("manualDescription"),
    readFailed: t("manualReadFailed"),
    loading: t("manualLoading"),
    balance: t("manualBalance"),
    balanceHelp: t("manualBalanceHelp"),
    unavailable: t("manualUnavailable"),
    amount: t("manualAmount"),
    amountHelp: t("manualAmountHelp"),
    amountInvalid: t("manualAmountInvalid"),
    amountPlaceholder: t("manualAmountPlaceholder"),
    method: t("manualMethod"),
    reference: t("manualReference"),
    receipt: t("manualReceipt"),
    receiptHelp: t("manualReceiptHelp"),
    receiptInvalid: t("manualReceiptInvalid"),
    removeReceipt: storageT("remove"),
    submit: t("manualSubmit"),
    submitting: t("manualSubmitting"),
    submitted: t("manualSubmitted"),
    submitFailed: t("manualSubmitFailed"),
    history: t("manualHistory"),
    empty: t("manualHistoryEmpty"),
    approved: t("manualApproved"),
    rejected: t("manualRejected"),
    pending: t("manualPending"),
    pendingTopup: (amount: string) => t("manualPendingTopup", { amount }),
    reviewNote: t("manualReviewNote"),
    refresh: t("refresh"),
    ...copyOverride,
  };
  return (
    <ManualPaymentCard
      copy={copy}
      locale={locale}
      summary={payments.summary.data}
      items={payments.history.data?.items}
      summaryPending={payments.summary.isPending}
      historyPending={payments.history.isPending}
      readError={Boolean(payments.summary.error || payments.history.error)}
      historyError={Boolean(payments.history.error)}
      refreshDisabled={
        !payments.isAuthenticated || payments.summary.isFetching || payments.history.isFetching
      }
      onRefresh={payments.refresh}
      renderReceipt={(id) => <ManualReceiptPreview id={id} />}
      form={form}
      showBalance={showBalance}
    />
  );
}
