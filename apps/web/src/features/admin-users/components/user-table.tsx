"use client";

import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserRow } from "../user-row";
import { formatAdminUsersAccountCount } from "../translations";
import type { AdminUsersTranslate } from "../translations";
import type { AdminUser, AdminUserRole } from "../types";

export interface UserTableProps {
  translate: AdminUsersTranslate;
  users: readonly AdminUser[];
  total: number;
  totalIsExact: boolean;
  rolePendingId: string | null;
  banPendingId: string | null;
  onToggleRole(identityId: string, currentRole: AdminUserRole): Promise<boolean>;
  onToggleBanned(identityId: string, currentlyBanned: boolean): Promise<boolean>;
}

export function UserTable({
  users,
  total,
  totalIsExact,
  rolePendingId,
  banPendingId,
  onToggleRole,
  onToggleBanned,
  translate,
}: UserTableProps): React.JSX.Element {
  return (
    <Table className="bg-card">
      <TableCaption>{formatAdminUsersAccountCount(translate, total, totalIsExact)}</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{translate("table.account")}</TableHead>
          <TableHead scope="col" className="hidden sm:table-cell">
            {translate("table.role")}
          </TableHead>
          <TableHead scope="col" className="hidden sm:table-cell">
            {translate("table.status")}
          </TableHead>
          <TableHead scope="col" className="text-end">
            {translate("table.actions")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((user) => (
          <UserRow
            key={user.id}
            user={user}
            translate={translate}
            rolePending={user.identityId !== null && rolePendingId === user.identityId}
            banPending={user.identityId !== null && banPendingId === user.identityId}
            onToggleRole={onToggleRole}
            onToggleBanned={onToggleBanned}
          />
        ))}
      </TableBody>
    </Table>
  );
}

export function UserTableSkeleton({
  translate,
}: {
  translate: AdminUsersTranslate;
}): React.JSX.Element {
  return (
    <div
      className="overflow-x-auto rounded-lg border bg-card"
      aria-busy="true"
      aria-label={translate("table.loading")}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-b px-4 py-3 sm:grid-cols-[minmax(12rem,1fr)_6rem_6rem_10rem]">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="hidden h-4 w-full sm:block" />
        <Skeleton className="hidden h-4 w-full sm:block" />
        <Skeleton className="h-4 w-9 sm:w-full" />
      </div>
      {Array.from({ length: 5 }).map((_, index) => (
        <div
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-4 sm:grid-cols-[minmax(12rem,1fr)_6rem_6rem_10rem]"
        >
          <div className="flex min-w-0 flex-col gap-2">
            <Skeleton className="h-4 w-36 max-w-full" />
            <Skeleton className="h-3 w-52 max-w-full" />
          </div>
          <Skeleton className="hidden h-5 w-14 sm:block" />
          <Skeleton className="hidden h-5 w-16 sm:block" />
          <Skeleton className="h-8 w-9 justify-self-end sm:w-36" />
        </div>
      ))}
    </div>
  );
}
