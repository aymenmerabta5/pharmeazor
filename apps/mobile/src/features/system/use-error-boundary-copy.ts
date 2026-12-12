import * as React from "react";
import * as Localization from "expo-localization";
import { isLocale, loadLocaleMessages, translate, type Locale } from "@/lib/i18n-model";

function deviceLocale(): Locale {
  const language = Localization.getLocales()[0]?.languageCode;
  return isLocale(language) ? language : "en";
}

export interface ErrorBoundaryCopy {
  title: string;
  description: string;
  retryLabel: string;
}

/**
 * Loads the device locale's `errors.unexpected.*` copy for the root error
 * boundary, which renders outside the i18n provider (it replaces the whole
 * layout), so the hook-based translations are unavailable there. Falls back
 * to the pure translate helper against the already-loaded catalogs.
 */
export function useErrorBoundaryCopy(error: Error): ErrorBoundaryCopy {
  const locale = React.useMemo(deviceLocale, []);
  const [copy, setCopy] = React.useState<ErrorBoundaryCopy | null>(null);
  React.useEffect(() => {
    console.error(error);
    let active = true;
    void loadLocaleMessages(locale).then(() => {
      if (!active) return;
      setCopy({
        title: translate(locale, "errors.unexpected.title"),
        description: translate(locale, "errors.unexpected.description"),
        retryLabel: translate(locale, "errors.unexpected.retry"),
      });
    });
    return () => {
      active = false;
    };
  }, [error, locale]);
  return {
    title: copy?.title ?? translate(locale, "errors.unexpected.title"),
    description: copy?.description ?? translate(locale, "errors.unexpected.description"),
    retryLabel: copy?.retryLabel ?? translate(locale, "errors.unexpected.retry"),
  };
}
