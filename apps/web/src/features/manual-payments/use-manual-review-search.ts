"use client";
import * as React from "react";
import type { ManualPayment } from "./model";

/**
 * Filter the review queue by the account that submitted the transfer.
 *
 * The queue is already bounded by the server, so filtering happens in the
 * browser: an administrator types an email (or an account id) and sees only the
 * matching receipts. Case is ignored so a pasted address always matches.
 */
export function useManualReviewSearch(items: readonly ManualPayment[] | undefined) {
  const [query, setQuery] = React.useState("");
  const needle = query.trim().toLowerCase();
  const filtered = React.useMemo(() => {
    if (!items || !needle) return items;
    return items.filter((item) => (item.ownerEmail ?? item.ownerId).toLowerCase().includes(needle));
  }, [items, needle]);
  return {
    query,
    setQuery,
    filtered,
    active: needle.length > 0,
  };
}
