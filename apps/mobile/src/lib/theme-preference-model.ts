/**
 * The theme preference model.
 *
 * No React Native import lives here on purpose: the unit tests run this file
 * under Bun, while the provider (theme-preference.tsx) owns the platform
 * plumbing.
 */
export const THEME_STORAGE_KEY = "pharmeazor.theme";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedScheme = "light" | "dark";

/** Anything that is not a stored choice falls back to the system scheme. */
export function parseThemePreference(value: string | null | undefined): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/** An explicit choice wins; "system" follows the device scheme. */
export function resolveThemeScheme(
  preference: ThemePreference,
  systemScheme: ResolvedScheme,
): ResolvedScheme {
  return preference === "system" ? systemScheme : preference;
}

/**
 * The classes the web build puts on the document root.
 *
 * Uniwind compiles the light/dark variants to a class selector *and* a
 * `prefers-color-scheme` media query. Leaving both classes off keeps the media
 * query in charge ("system"); setting one class makes the choice explicit.
 */
export function themeClassNames(
  preference: ThemePreference,
  scheme: ResolvedScheme,
): { light: boolean; dark: boolean } {
  if (preference === "system") return { light: false, dark: false };
  return { light: scheme === "light", dark: scheme === "dark" };
}
