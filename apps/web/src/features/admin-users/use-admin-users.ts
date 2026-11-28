"use client";

import * as React from "react";
import { useAdminUserMutations } from "./mutations";
import { useAdminUsersData, resolveAdminUsersError } from "./queries";
import { translateAdminUsersError } from "./translations";
import { useAdminUsersTranslations } from "./use-admin-users-translations";
import { DEFAULT_ADMIN_USERS_FILTERS } from "./types";
import type {
  AdminUsersFilterInput,
  AdminUsersFilters,
  AdminUsersInitialData,
  AdminUserRole,
} from "./types";

export function useAdminUsers(initialData?: AdminUsersInitialData) {
  const translate = useAdminUsersTranslations();
  const [filters, setFilters] = React.useState<AdminUsersFilters>(DEFAULT_ADMIN_USERS_FILTERS);
  const isDefaultRequest = filters.search.length === 0;
  const query = useAdminUsersData(filters, isDefaultRequest ? initialData : undefined);
  const mutations = useAdminUserMutations();

  const applyFilters = React.useCallback((input: AdminUsersFilterInput): void => {
    setFilters((current) => ({ ...current, search: input.search.trim() }));
  }, []);

  return {
    users: query.data?.users ?? [],
    total: query.data?.total,
    filters,
    isPending: query.isPending,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    queryError: translateAdminUsersError(resolveAdminUsersError(query.error), translate),
    mutationError: translateAdminUsersError(resolveAdminUsersError(mutations.error), translate),
    hasMore: query.hasMore,
    totalIsExact: query.totalIsExact,
    applyFilters,
    clearFilters: () => applyFilters({ search: "" }),
    loadMore: query.loadMore,
    retry: query.retry,
    resetMutationError: mutations.resetErrors,
    async toggleRole(identityId: string, currentRole: AdminUserRole): Promise<boolean> {
      return await mutations.updateRole(identityId, currentRole === "admin" ? "user" : "admin");
    },
    async toggleBanned(identityId: string, currentlyBanned: boolean): Promise<boolean> {
      return await mutations.updateBanned(identityId, !currentlyBanned);
    },
    rolePendingId: mutations.rolePendingId,
    banPendingId: mutations.banPendingId,
  };
}
