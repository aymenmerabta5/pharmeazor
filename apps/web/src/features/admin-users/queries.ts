"use client";

import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { orpc } from "@/lib/orpc";
import { resolveRpcError } from "@/lib/query-client";
import type { AdminUsersFilters, AdminUsersInitialData, AdminUsersQueryState } from "./types";

export interface AdminUsersQueryOptionsConfig {
  initialData?: AdminUsersInitialData;
}
export function resolveAdminUsersError(error: unknown) {
  return error ? (resolveRpcError(error) ?? {}) : null;
}
export function adminUsersInfiniteQueryOptions(
  input: AdminUsersFilters,
  config: AdminUsersQueryOptionsConfig = {},
) {
  return orpc.adminUsers.list.infiniteOptions({
    input: (page: number) => ({ search: input.search, page, limit: input.limit }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages, lastPageParam) => {
      if (lastPage.users.length === 0) return undefined;
      const loaded = allPages.reduce((count, page) => count + page.users.length, 0);
      return loaded < lastPage.total ? lastPageParam + 1 : undefined;
    },
    ...(config.initialData
      ? { initialData: { pages: [config.initialData], pageParams: [1] } }
      : {}),
  });
}
export function adminUsersQueryKey() {
  return orpc.adminUsers.list.key();
}
export function useAdminUsersData(
  input: AdminUsersFilters,
  initialData?: AdminUsersInitialData,
): AdminUsersQueryState {
  const query = useInfiniteQuery(
    adminUsersInfiniteQueryOptions(input, initialData ? { initialData } : undefined),
  );
  const fetchNextPage = query.fetchNextPage;
  const loadMore = React.useCallback(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, query.hasNextPage, query.isFetchingNextPage]);
  const data = query.data
    ? {
        users: query.data.pages.flatMap((page) =>
          page.users.map((user) => ({ ...user, identityId: user.id })),
        ),
        total: query.data.pages[query.data.pages.length - 1]?.total ?? 0,
      }
    : undefined;
  return {
    data,
    error: query.error,
    isFetching: query.isFetching,
    isPending: query.isPending,
    isFetchingNextPage: query.isFetchingNextPage,
    hasMore: query.hasNextPage,
    totalIsExact: true,
    loadMore,
    retry: async () => {
      await query.refetch();
    },
  };
}
