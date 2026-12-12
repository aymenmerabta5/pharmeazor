import * as React from "react";
import { useAuth } from "@/hooks/use-auth";
import { filterManualReviewQueue } from "./model";
import { useManualReviewQueueQuery, useManualSummaryQuery } from "./queries";

/**
 * The administrator's transfer review queue reads and search.
 *
 * The queue refreshes itself, so the only control left is the account filter.
 */
export function useAdminQueue() {
  const { isAuthenticated } = useAuth();
  const summary = useManualSummaryQuery(isAuthenticated);
  const canReview = summary.data?.canReview === true;
  const queue = useManualReviewQueueQuery(isAuthenticated && canReview);
  const [query, setQuery] = React.useState("");
  const filtered = filterManualReviewQueue(queue.data?.items, query);
  const items = filtered ?? [];
  const searchActive = query.trim().length > 0;
  const loading = (summary.isPending && !summary.data) || (queue.isPending && !queue.data);
  return { summary, queue, canReview, query, setQuery, items, searchActive, loading };
}
