"use client";
import type * as React from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { formatManualAmount } from "./model";
import { ManualPaymentForm } from "./payment-form";
import { useManualHistory, useManualSummary } from "./queries";

/**
 * The top-up form with its own instructions.
 *
 * The receiving account and the accepted methods are account-scoped and live
 * behind the authenticated RPC boundary, so the panel loads its own summary
 * instead of making every caller fetch it first. One top-up may wait for review
 * at a time: while one is pending the form is replaced by a notice, because the
 * server rejects a second submission until an administrator decides on the first.
 */
export function ManualPaymentPanel(): React.JSX.Element {
  const t = useSurfaceTranslations("billing");
  const locale = useSurfaceLocale();
  const summary = useManualSummary();
  const history = useManualHistory();
  if ((!summary.data && summary.isPending) || (!history.data && history.isPending))
    return <Skeleton className="h-48 w-full" aria-label={t("manualLoading")} />;
  if (summary.error || !summary.data || history.error || !history.data)
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{t("manualReadFailed")}</AlertDescription>
      </Alert>
    );
  const pending = history.data.items.find((item) => item.status === "pending");
  if (pending)
    return (
      <Alert role="status">
        <AlertDescription>
          {t("manualPendingTopup", { amount: formatManualAmount(pending.amountMinor, locale) })}
        </AlertDescription>
      </Alert>
    );
  return <ManualPaymentForm summary={summary.data} />;
}
