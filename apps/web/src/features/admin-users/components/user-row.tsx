"use client";

import type * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableCell, TableRow } from "@/components/ui/table";
import { UserRowConfirmationDialog } from "./user-row-confirmation";
import type { AdminUsersTranslate } from "../translations";
import type { AdminUserActionOptions, useAdminUserAction } from "../use-admin-user-action";

export interface UserRowProps
  extends
    Pick<AdminUserActionOptions, "user" | "rolePending" | "banPending">,
    ReturnType<typeof useAdminUserAction> {
  translate: AdminUsersTranslate;
}

export function UserRow({
  user,
  rolePending,
  banPending,
  confirmation,
  canManage,
  pending,
  chooseRole,
  chooseBan,
  cancel,
  confirmAction,
  translate,
}: UserRowProps): React.JSX.Element {
  const roleBadge = (
    <Badge variant={user.role === "admin" ? "destructive" : "outline"}>
      {translate(user.role === "admin" ? "roles.admin" : "roles.user")}
    </Badge>
  );
  const statusBadge = (
    <Badge variant={user.banned ? "destructive" : "success"}>
      {translate(user.banned ? "status.suspended" : "status.active")}
    </Badge>
  );

  return (
    <>
      <TableRow>
        <TableCell className="w-full max-w-0">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="truncate font-medium">{user.name ?? user.email}</span>
            <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 sm:hidden">
              {roleBadge}
              {statusBadge}
            </div>
          </div>
        </TableCell>
        <TableCell className="hidden sm:table-cell">{roleBadge}</TableCell>
        <TableCell className="hidden sm:table-cell">{statusBadge}</TableCell>
        <TableCell>
          <div className="flex justify-end">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={translate("table.actions")}
                    disabled={!canManage}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="flex flex-col gap-1">
                    <span className="truncate font-medium">{user.name ?? user.email}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {user.email}
                    </span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={rolePending} onClick={chooseRole}>
                    {rolePending
                      ? translate("actions.updating")
                      : translate(user.role === "admin" ? "actions.demote" : "actions.promote")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant={user.banned ? "default" : "destructive"}
                    disabled={banPending}
                    onClick={chooseBan}
                  >
                    {banPending
                      ? translate("actions.updating")
                      : translate(user.banned ? "actions.restore" : "actions.suspend")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </TableCell>
      </TableRow>

      <UserRowConfirmationDialog
        translate={translate}
        confirmation={confirmation}
        user={user}
        pending={pending}
        canManage={canManage}
        onCancel={cancel}
        onConfirm={() => void confirmAction()}
      />
    </>
  );
}
