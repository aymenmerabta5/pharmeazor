import { describe, expect, it } from "bun:test";
import ar from "../src/i18n/messages/ar.json";
import en from "../src/i18n/messages/en.json";
import fr from "../src/i18n/messages/fr.json";

/**
 * The mobile catalogs are typed from en.json only and cast at runtime, so a
 * missing fr/ar key would silently fall back to English. This pins the key set
 * of every locale to the English reference.
 */
function flatten(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) =>
    flatten(entry, prefix ? `${prefix}.${key}` : key),
  );
}

describe("mobile translation catalogs", () => {
  it("keep the same key set in en, fr and ar", () => {
    const reference = new Set(flatten(en));
    expect(reference.size).toBeGreaterThan(0);
    for (const [locale, catalog] of [
      ["fr", fr],
      ["ar", ar],
    ] as const) {
      const keys = new Set(flatten(catalog));
      const missing = [...reference].filter((key) => !keys.has(key));
      const extra = [...keys].filter((key) => !reference.has(key));
      expect({ locale, missing, extra }).toEqual({ locale, missing: [], extra: [] });
    }
  });
});
