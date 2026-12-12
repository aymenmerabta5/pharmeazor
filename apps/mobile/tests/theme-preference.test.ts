import { describe, expect, it } from "bun:test";
import {
  parseThemePreference,
  resolveThemeScheme,
  THEME_STORAGE_KEY,
  themeClassNames,
} from "../src/lib/theme-preference-model";

describe("theme preference model", () => {
  it("keeps the stored key stable", () => {
    expect(THEME_STORAGE_KEY).toBe("pharmeazor.theme");
  });

  it("accepts only the three known preferences", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
  });

  it("falls back to the system scheme for missing or unknown values", () => {
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference(undefined)).toBe("system");
    expect(parseThemePreference("")).toBe("system");
    expect(parseThemePreference("sepia")).toBe("system");
  });

  it("follows the device scheme only when the preference is system", () => {
    expect(resolveThemeScheme("system", "dark")).toBe("dark");
    expect(resolveThemeScheme("system", "light")).toBe("light");
    expect(resolveThemeScheme("dark", "light")).toBe("dark");
    expect(resolveThemeScheme("light", "dark")).toBe("light");
  });

  it("resolves every preference against every device scheme", () => {
    for (const scheme of ["light", "dark"] as const) {
      expect(resolveThemeScheme("system", scheme)).toBe(scheme);
      // An explicit preference ignores what the device reports.
      expect(resolveThemeScheme("light", scheme)).toBe("light");
      expect(resolveThemeScheme("dark", scheme)).toBe("dark");
    }
  });

  it("sets no root class for the system preference", () => {
    expect(themeClassNames("system", "dark")).toEqual({ light: false, dark: false });
    expect(themeClassNames("system", "light")).toEqual({ light: false, dark: false });
  });

  it("sets exactly one root class for an explicit preference", () => {
    expect(themeClassNames("dark", "dark")).toEqual({ light: false, dark: true });
    expect(themeClassNames("light", "light")).toEqual({ light: true, dark: false });
  });
});
