import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authScopedQueryKey, currentQueryAuthScope, type QueryAuthScope } from "@/lib/query-client";
import { orpc } from "@/lib/orpc";

const ANONYMOUS_ME_QUERY_KEY = ["auth", "anonymous", "me"] as const;

/**
 * The one cache key for the current application context ("me").
 *
 * Every surface that needs the signed-in user, role or active workspace reads
 * this key, so the payload is fetched once per auth scope and shared from the
 * cache afterwards.
 */
export function meQueryKey(scope: QueryAuthScope | null): readonly unknown[] {
  const options = orpc.me.queryOptions();
  return scope ? authScopedQueryKey(scope, options.queryKey) : ANONYMOUS_ME_QUERY_KEY;
}

export function useMeQuery(enabled = true) {
  const scope = currentQueryAuthScope(useQueryClient());
  return useQuery({
    ...orpc.me.queryOptions(),
    queryKey: meQueryKey(scope),
    enabled: enabled && Boolean(scope),
  });
}
