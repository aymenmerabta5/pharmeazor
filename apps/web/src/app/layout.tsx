import { designSystemContract } from "@repo/ui/contract";
import * as React from "react";
import type { Metadata } from "next";
import { AppProviders, AppPageBoundary } from "../components/providers";
import { AppShell } from "../components/app-shell";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { connection } from "next/server";
import { getSurfaceTranslations } from "../lib/translations.server";
import { StandaloneLocaleLoadingFallback } from "../lib/translations.standalone";
import {
  LOCALE_BOOTSTRAP_SCRIPT,
  THEME_BOOTSTRAP_SCRIPT,
  localeRequestScript,
} from "../lib/inline-scripts";
import { clientMessages } from "../i18n/client-messages";
import type { Locale } from "../i18n/routing";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getSurfaceTranslations("metadata");
  return { title: t("siteTitle"), description: t("siteDescription") };
}

async function LocalizedApp({
  children,
}: Readonly<{ children: React.ReactNode }>): Promise<React.JSX.Element> {
  await connection();
  const locale = (await getLocale()) as Locale;
  // Client components only receive the namespaces they actually read; the
  // full catalog stays on the server for server components and metadata.
  const messages = clientMessages(await getMessages());
  const localeDocumentScript = localeRequestScript(locale);
  return (
    <>
      <script id="locale-request" dangerouslySetInnerHTML={{ __html: localeDocumentScript }} />
      <NextIntlClientProvider locale={locale} messages={messages}>
        <AppProviders>
          <AppShell>
            <AppPageBoundary>{children}</AppPageBoundary>
          </AppShell>
        </AppProviders>
      </NextIntlClientProvider>
    </>
  );
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <script id="theme-bootstrap" dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
        <script
          id="locale-bootstrap"
          dangerouslySetInnerHTML={{ __html: LOCALE_BOOTSTRAP_SCRIPT }}
        />
      </head>
      <body className="antialiased bg-background text-foreground">
        <React.Suspense fallback={<StandaloneLocaleLoadingFallback />}>
          <LocalizedApp>{children}</LocalizedApp>
        </React.Suspense>
      </body>
    </html>
  );
}

const configuredDesignSystemApp = designSystemContract.apps.find(
  (candidate) => candidate.id === "web",
);
const configuredDesignSystemAdapter = designSystemContract.adapters.find(
  (candidate) => candidate.id === "next",
);
if (
  configuredDesignSystemApp?.adapter !== "next" ||
  configuredDesignSystemAdapter?.version !== 1 ||
  configuredDesignSystemAdapter?.status !== "applicable"
) {
  throw new Error("Pharmeazor design-system invariant: web/next/v1");
}
