"use client";

import type * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import type { DashboardErrorKind } from "../../model";

/**
 * The overview's failure banner.
 *
 * The route's body is never shown: the HTTP status decides the action only.
 * `blocking` means no snapshot exists yet; `refresh` keeps the panels visible.
 */
export function OverviewErrorBanner({
  errorKind,
  tone,
  onRetry,
}: {
  errorKind: DashboardErrorKind;
  tone: "blocking" | "refresh";
  onRetry: () => void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const action =
    errorKind === "unauthorized" ? (
      <Button
        variant="outline"
        size="sm"
        render={<Link href="/auth/sign-in" />}
        nativeButton={false}
      >
        {t("signIn")}
      </Button>
    ) : errorKind === "forbidden" ? null : (
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t("overview.retry")}
      </Button>
    );

  return (
    <div
      role={tone === "blocking" ? "alert" : "status"}
      className={
        tone === "blocking"
          ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-5 py-4"
          : "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-5 py-3"
      }
    >
      <p
        className={
          tone === "blocking" ? "text-sm text-destructive" : "text-sm text-muted-foreground"
        }
      >
        {t("overview.error")}
      </p>
      {action}
    </div>
  );
}
