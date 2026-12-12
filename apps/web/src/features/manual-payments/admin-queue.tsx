"use client";
import type * as React from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSurfaceTranslations } from "@/lib/translations";
import { ManualReviewQueue } from "./components/review-queue";
import { ManualReviewRow } from "./payment-review";
import { useManualReviewQueue, useManualSummary } from "./queries";
import { useManualReviewSearch } from "./use-manual-review-search";

/**
 * The administrator's transfer review queue.
 *
 * Approving a receipt credits the wallet inside the review transaction, so this
 * view is the whole manual fulfilment path: no second grant step exists to
 * forget. The customer spends the balance on a plan afterwards. The queue
 * refreshes itself, so the only control left is the account filter.
 */
export function ManualAdminQueue(): React.JSX.Element {
  const t = useSurfaceTranslations("billing");
  const common = useSurfaceTranslations("common");
  const summary = useManualSummary();
  const canReview = summary.data?.canReview === true;
  const queue = useManualReviewQueue(canReview);
  const search = useManualReviewSearch(queue.data?.items);
  const items = search.filtered ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1">{t("manualQueue")}</CardTitle>
        <CardDescription className="max-w-[65ch]">{t("manualQueueDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {summary.error || queue.error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t("manualQueueFailed")}</AlertDescription>
          </Alert>
        ) : null}
        {!summary.data && summary.isPending ? (
          <Skeleton className="h-48 w-full" aria-label={t("manualLoading")} />
        ) : null}
        {summary.data && !canReview ? (
          <Alert>
            <AlertDescription>{t("manualQueueHelp")}</AlertDescription>
          </Alert>
        ) : null}
        {queue.isPending && !queue.data ? (
          <Skeleton className="h-48 w-full" aria-label={t("manualQueueLoading")} />
        ) : null}
        {queue.data ? (
          <>
            {queue.data.items.length > 0 ? (
              <Input
                type="search"
                value={search.query}
                onChange={(event) => search.setQuery(event.target.value)}
                placeholder={common("search")}
                aria-label={common("search")}
                autoComplete="off"
                className="max-w-sm"
              />
            ) : null}
            <ManualReviewQueue empty={items.length === 0} filtered={search.active}>
              {items.map((item) => (
                <ManualReviewRow key={item.id} item={item} />
              ))}
            </ManualReviewQueue>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
