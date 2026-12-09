/**
 * Inline scripts the root document renders before hydration.
 *
 * They are constants rather than literals inside `layout.tsx` so the CSP hash
 * mechanism in `next.config.ts` hashes exactly the bytes the page renders.
 */

export const THEME_BOOTSTRAP_SCRIPT =
  '(function(){try{var t=localStorage.getItem("theme");if(t!=="light"&&t!=="dark"&&t!=="system")t="light";if(t==="system")t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";var d=document.documentElement;d.classList.remove("light","dark");d.classList.add(t);if(t==="light"||t==="dark")d.style.colorScheme=t;}catch(e){document.documentElement.classList.add("light");}})();';

export const LOCALE_BOOTSTRAP_SCRIPT =
  '(function(){try{var match=document.cookie.match(/(?:^|; )NEXT_LOCALE=([^;]*)/);var locale=match?decodeURIComponent(match[1]):"en";if(locale!=="en"&&locale!=="fr"&&locale!=="ar")locale="en";document.documentElement.lang=locale;document.documentElement.dir=locale==="ar"?"rtl":"ltr";}catch{}})();';

export const INLINE_SCRIPT_LOCALES = ["en", "fr", "ar"] as const;
export type InlineScriptLocale = (typeof INLINE_SCRIPT_LOCALES)[number];

export function localeRequestScript(locale: InlineScriptLocale): string {
  const direction = locale === "ar" ? "rtl" : "ltr";
  return (
    "document.documentElement.lang=" +
    JSON.stringify(locale) +
    ";document.documentElement.dir=" +
    JSON.stringify(direction) +
    ";"
  );
}
