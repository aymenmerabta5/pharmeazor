"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useSurfaceTranslations } from "@/lib/translations";

const nav = [
  { labelKey: "title", href: "/settings" },
  { labelKey: "billing", href: "/settings/billing" },
] as const;

/** Tab navigation for the settings surface; it is the only client state the layout needs. */
export function SettingsTabNav(): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const pathname = usePathname();
  return (
    <nav
      aria-label={t("title")}
      className="flex flex-wrap items-center gap-1 border-b border-border/70 pb-3"
    >
      {nav.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={pathname === item.href ? "page" : undefined}
          className={cn(
            "inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium transition-colors",
            pathname === item.href ||
              (pathname.startsWith(item.href + "/") && item.href !== "/settings")
              ? "bg-accent text-accent-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
          )}
        >
          {t(item.labelKey)}
        </Link>
      ))}
      <Link
        href="/settings/workspace"
        aria-current={pathname.startsWith("/settings/workspace") ? "page" : undefined}
        className={cn(
          "inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium transition-colors",
          pathname.startsWith("/settings/workspace")
            ? "bg-accent text-accent-foreground"
            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        )}
      >
        {t("workspace")}
      </Link>
    </nav>
  );
}
