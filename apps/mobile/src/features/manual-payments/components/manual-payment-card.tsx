import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type {
  ManualSummary,
  ManualPayment,
  ManualPaymentCopy,
  ManualPaymentFormState,
} from "../types";
import { money } from "./format";
import { ManualHistoryCard } from "./manual-history-card";
import { ManualSummaryCard } from "./manual-summary-card";
import { ManualTopupForm } from "./manual-topup-form";

export interface ManualPaymentCardProps {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly summary?: ManualSummary;
  readonly items?: readonly ManualPayment[];
  readonly summaryPending: boolean;
  readonly historyPending: boolean;
  readonly readError: boolean;
  readonly historyError: boolean;
  readonly refreshDisabled: boolean;
  readonly showBalance?: boolean;
  readonly form: ManualPaymentFormState;
  readonly onRefresh: () => void;
  readonly renderReceipt: (id: string) => React.ReactNode;
}

export function ManualPaymentCard({
  copy,
  locale,
  summary,
  items,
  summaryPending,
  historyPending,
  readError,
  historyError,
  refreshDisabled,
  showBalance = true,
  form,
  onRefresh,
  renderReceipt,
}: ManualPaymentCardProps): React.JSX.Element {
  // One top-up may wait for review at a time: while one is pending the form
  // is replaced by a notice, because the server rejects a second submission
  // until an administrator decides on the first.
  const pendingTopup = items?.find((item) => item.status === "pending");
  return (
    <View className="gap-5">
      <ManualSummaryCard
        copy={copy}
        locale={locale}
        summary={summary}
        summaryPending={summaryPending}
        readError={readError}
        showBalance={showBalance}
      />

      {pendingTopup ? (
        <Alert accessibilityRole="alert">
          <AlertDescription>
            {copy.pendingTopup(money(pendingTopup.amountMinor, locale))}
          </AlertDescription>
        </Alert>
      ) : summary?.enabled ? (
        <ManualTopupForm copy={copy} locale={locale} state={form} />
      ) : null}

      <ManualHistoryCard
        copy={copy}
        locale={locale}
        items={items}
        historyPending={historyPending}
        historyError={historyError}
        refreshDisabled={refreshDisabled}
        onRefresh={onRefresh}
        renderReceipt={renderReceipt}
      />
    </View>
  );
}
