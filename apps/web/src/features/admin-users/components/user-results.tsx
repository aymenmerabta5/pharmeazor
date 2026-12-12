"use client";

import * as React from "react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { UserTable, UserTableSkeleton } from "./user-table";
import type { useAdminUsers } from "../use-admin-users";
import type { AdminUsersTranslate } from "../translations";

const LOAD_MORE_ROOT_MARGIN = "400px 0px";

export interface AdminUsersResultsProps {
  admin: ReturnType<typeof useAdminUsers>;
  translate: AdminUsersTranslate;
}

export function AdminUsersResults({ admin, translate }: AdminUsersResultsProps): React.JSX.Element {
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);
  const [sentinelVisible, setSentinelVisible] = React.useState(false);

  React.useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => setSentinelVisible(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: LOAD_MORE_ROOT_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (!sentinelVisible || !admin.hasMore || admin.isFetchingNextPage) return;
    admin.loadMore();
  }, [sentinelVisible, admin.hasMore, admin.isFetchingNextPage, admin.loadMore]);

  const showEmpty =
    admin.total !== undefined && !admin.isPending && !admin.queryError && admin.users.length === 0;
  return (
    <>
      {admin.queryError ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{translate("list.loadErrorTitle")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{admin.queryError}</span>
            {admin.retry ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void admin.retry?.()}
              >
                {translate("list.retry")}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {admin.mutationError ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{translate("list.saveErrorTitle")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{admin.mutationError}</span>
            <Button type="button" size="sm" variant="outline" onClick={admin.resetMutationError}>
              {translate("list.dismiss")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {admin.isPending ? (
        <UserTableSkeleton translate={translate} />
      ) : showEmpty ? (
        <Empty className="rounded-lg border bg-card">
          <EmptyHeader>
            <EmptyTitle>
              {translate(admin.filters.search ? "list.emptySearchTitle" : "list.emptyTitle")}
            </EmptyTitle>
            <EmptyDescription>
              {admin.filters.search
                ? translate("list.emptySearchDescription")
                : translate("list.emptyDescription")}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex justify-center gap-2">
            {admin.filters.search ? (
              <Button type="button" variant="outline" onClick={admin.clearFilters}>
                {translate("list.clearSearch")}
              </Button>
            ) : (
              <Link href="/admin/users/create" className={buttonVariants()}>
                {translate("list.create")}
              </Link>
            )}
          </EmptyContent>
        </Empty>
      ) : admin.total !== undefined ? (
        <UserTable
          translate={translate}
          users={admin.users}
          total={admin.total}
          totalIsExact={admin.totalIsExact}
          rolePendingId={admin.rolePendingId}
          banPendingId={admin.banPendingId}
          onToggleRole={admin.toggleRole}
          onToggleBanned={admin.toggleBanned}
        />
      ) : null}
      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
      {admin.isFetchingNextPage ? (
        <p role="status" className="text-center text-sm text-muted-foreground">
          {translate("table.loading")}
        </p>
      ) : null}
    </>
  );
}
