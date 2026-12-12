"use client";

import * as React from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { HeaderUserMenu } from "./header-user-menu";
import type { WorkspaceIdentity } from "./workspace-identity";
import { ThemeToggle } from "./theme-toggle";
import { LocaleSwitcher } from "./locale-switcher";
import type { WorkspaceDestination } from "@/features/app-shell/navigation-model";
import { useSurfaceTranslations } from "@/lib/translations";

export interface HeaderActionsProps {
  identity: WorkspaceIdentity;
  onNavigate(destination: WorkspaceDestination): void;
  onSignOut(): Promise<void>;
  mobileMenu?: React.ReactNode;
}

export function HeaderActions({
  identity,
  onNavigate,
  onSignOut,
  mobileMenu,
}: HeaderActionsProps): React.JSX.Element {
  const t = useSurfaceTranslations("header");
  const common = useSurfaceTranslations("common");
  const hasMobileMenu = Boolean(mobileMenu);
  return (
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      <div
        className={
          hasMobileMenu
            ? "hidden items-center gap-1 sm:flex sm:gap-2"
            : "flex items-center gap-1 sm:gap-2"
        }
      >
        <LocaleSwitcher className="w-20 shrink-0 sm:w-28" />
        <ThemeToggle />
        {identity.status === "pending" ? (
          <div className="size-8 motion-safe:animate-pulse rounded-full bg-muted" aria-hidden />
        ) : identity.status === "authenticated" ? (
          <div className="flex items-center gap-2">
            <HeaderUserMenu user={identity.user} onNavigate={onNavigate} onSignOut={onSignOut} />
          </div>
        ) : identity.status === "error" ? (
          <div className="flex items-center gap-2" role="status">
            <span className="hidden text-xs text-muted-foreground md:inline">
              {t("accountUnavailable")}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={identity.retry}
              aria-label={t("retryAccount")}
            >
              {common("retry")}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Link
              className={buttonVariants({
                variant: "ghost",
                size: "sm",
                className: "hidden sm:inline-flex",
              })}
              href="/auth/sign-in"
            >
              {t("signIn")}
            </Link>
            <Link className={buttonVariants({ size: "sm" })} href="/auth/sign-up">
              {t("signUp")}
            </Link>
          </div>
        )}
      </div>
      {hasMobileMenu ? <div className="sm:hidden">{mobileMenu}</div> : null}
    </div>
  );
}
