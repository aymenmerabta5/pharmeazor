import { useQuery } from "@tanstack/react-query";
import { orpc } from "@/lib/orpc";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";

/**
 * The signed-in catalog read.
 *
 * The billing snapshot carries the plan catalog beside the account's
 * subscriptions, so the pricing screen prices its cards from the same rows
 * the checkout charges. The query key matches the billing feature's, so
 * both screens share one cache entry.
 */
export function usePricingSnapshotQuery(enabled: boolean) {
  return useQuery(orpc.billing.subscriptions.queryOptions({ enabled }));
}

interface PublicPlansResponse {
  readonly plans?: readonly unknown[];
}

async function fetchPublicPricingPlans(): Promise<PublicPlansResponse> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/billing/plans`, {
    headers: await mobileRouteHeaders(),
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("pricing_catalog_request_failed");
  return (await response.json()) as PublicPlansResponse;
}

/**
 * The signed-out catalog read.
 *
 * The web pricing page reads the public catalog server-side; the phone
 * reads the twin Next route, which returns the same rows. Signed-in
 * visitors keep using the snapshot above (it also carries their current
 * plan), so both states price their cards from one catalog.
 */
export function usePublicPricingPlansQuery(enabled: boolean) {
  return useQuery({
    queryKey: ["pricing", "public-plans"] as const,
    queryFn: fetchPublicPricingPlans,
    staleTime: 60_000,
    enabled,
  });
}
