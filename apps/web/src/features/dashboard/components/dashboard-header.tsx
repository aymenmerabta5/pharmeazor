"use client";
import type * as React from "react";
import { useSurfaceTranslations } from "@/lib/translations";

export function DashboardHeader(): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  return (
    <div className="space-y-2">
      <h1 className="text-3xl font-semibold tracking-tight">{t("header.title")}</h1>
      <p className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
        {t("single.description")}
      </p>
    </div>
  );
}
