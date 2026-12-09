import type * as React from "react";
import { getSurfaceTranslations } from "@/lib/translations.server";
import { SettingsTabNav } from "./settings-tab-nav";

export default async function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}): Promise<React.JSX.Element> {
  const t = await getSurfaceTranslations("settings");
  return (
    <main className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
      <div className="flex min-w-0 flex-col gap-7">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="max-w-[65ch] text-sm leading-6 text-muted-foreground">{t("description")}</p>
        </div>
        <SettingsTabNav />
        <section className="min-w-0">{children}</section>
      </div>
    </main>
  );
}
