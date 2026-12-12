import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The `agent` namespace has three hand-maintained mirrors of `messages/*.json`:
 * the two `SurfaceMessageKeys` unions and the three standalone catalogs. They
 * drift silently because a missing key is not a type error at the call site,
 * the standalone surface just renders the raw message key. This test pins the
 * key sets together.
 */

const appRoot = join(import.meta.dir, "..");
const repoRoot = join(appRoot, "..", "..");

function readCatalog(path: string): Record<string, Record<string, string>> {
  return JSON.parse(readFileSync(join(appRoot, path), "utf8"));
}

function catalogAgentKeys(path: string): string[] {
  return Object.keys(readCatalog(path).agent).sort();
}

function unionAgentKeys(path: string): string[] {
  const source = readFileSync(join(appRoot, path), "utf8");
  const start = source.indexOf("  agent:");
  const end = source.indexOf("  transactionalEmail:");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const block = source.slice(start, end);
  const keys = [...block.matchAll(/\| "([^"]+)"/g)].map((match) => match[1] as string);
  return [...new Set(keys)].sort();
}

const reference = catalogAgentKeys("messages/en.json");

const catalogMirrors = [
  "messages/fr.json",
  "messages/ar.json",
  "src/lib/translations.en.json",
  "src/lib/translations.fr.json",
  "src/lib/translations.ar.json",
];

const unionMirrors = ["src/lib/translations.server.ts", "src/lib/translations.standalone.ts"];

describe("agent translation mirrors", () => {
  it("has a non-empty agent key set in the reference catalog", () => {
    expect(reference.length).toBeGreaterThan(0);
  });

  for (const path of catalogMirrors) {
    it(`${path} carries every agent key`, () => {
      expect(catalogAgentKeys(path)).toEqual(reference);
    });
  }

  for (const path of unionMirrors) {
    it(`${path} SurfaceMessageKeys.agent carries every agent key`, () => {
      expect(unionAgentKeys(path)).toEqual(reference);
    });
  }
});

/**
 * Cross-app parity: web (`apps/web/messages`) and mobile
 * (`apps/mobile/src/i18n/messages`) present the same product, so every key
 * present in both catalogs must carry the identical value in each locale.
 * Keys inside shared namespaces are copied to the other platform, so an
 * asymmetric key outside the allowlist below is drift, not platform wording.
 */
type FlattenedCatalog = Record<string, string>;

function flattenCatalog(value: unknown, prefix = ""): FlattenedCatalog {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { [prefix]: value as string };
  }
  const flattened: FlattenedCatalog = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    Object.assign(flattened, flattenCatalog(entry, prefix ? `${prefix}.${key}` : key));
  }
  return flattened;
}

function readFlattenedCatalog(path: string): FlattenedCatalog {
  return flattenCatalog(JSON.parse(readFileSync(join(repoRoot, path), "utf8")));
}

function unionKeySet(path: string): Set<string> {
  const source = readFileSync(join(repoRoot, path), "utf8");
  const start = source.indexOf("export interface SurfaceMessageKeys {");
  const end = source.indexOf("export type SurfaceNamespace", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const keys = new Set<string>();
  let namespace = "";
  for (const line of source.slice(start, end).split("\n")) {
    const match = /^ {2}(\w+):/.exec(line);
    if (match?.[1]) namespace = match[1];
    if (!namespace) continue;
    for (const quoted of line.matchAll(/"([^"]+)"/g)) {
      if (quoted[1]) keys.add(`${namespace}.${quoted[1]}`);
    }
  }
  return keys;
}

const LOCALES = ["en", "fr", "ar"] as const;

const catalogsByLocale = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    {
      webMessages: readFlattenedCatalog(`apps/web/messages/${locale}.json`),
      webStandalone: readFlattenedCatalog(`apps/web/src/lib/translations.${locale}.json`),
      mobile: readFlattenedCatalog(`apps/mobile/src/i18n/messages/${locale}.json`),
    },
  ]),
) as Record<
  (typeof LOCALES)[number],
  { webMessages: FlattenedCatalog; webStandalone: FlattenedCatalog; mobile: FlattenedCatalog }
>;

/**
 * Truly platform-specific namespaces, with their current key counts. Parity
 * means the same copy for shared features, not identical app shells: mobile
 * tab-bar/menu/wallet/landing screens have no web counterpart (web uses
 * `navigation`/`header`/`billing`/`home`), and `chat` is a legacy web
 * namespace no web screen reads (mobile chat lives in `agent`). `marketing`
 * is a legacy scaffold namespace carried by mobile and the web standalone
 * catalog but read by no screen in either app. Adding a key to one of these
 * namespaces must update the count here deliberately.
 */
const MOBILE_ONLY_NAMESPACES: Readonly<Record<string, number>> = {
  landing: 13,
  marketing: 49,
  menu: 12,
  tabs: 4,
  wallet: 27,
};
const WEB_ONLY_NAMESPACES: Readonly<Record<string, number>> = { chat: 29 };

/**
 * `profile.quickLinks` is structural, not copy: web models the quick-links
 * card as a `profile.quickLinksTitle` string plus a `profile.quickLinks.*`
 * description dict, while the mobile profile screen reads the title through
 * the `profile.quickLinks` leaf. The copy itself must stay identical (pinned
 * below); switching the mobile call site to `quickLinksTitle` is feature
 * work that can then drop this exception.
 */
const WEB_ONLY_PROFILE_QUICK_LINKS = [
  "profile.quickLinks.adminDescription",
  "profile.quickLinks.agentDescription",
  "profile.quickLinks.billingDescription",
  "profile.quickLinks.dashboardDescription",
  "profile.quickLinks.pdfDescription",
  "profile.quickLinks.settingsDescription",
  "profile.quickLinks.storageDescription",
  "profile.quickLinks.workspaceDescription",
] as const;

describe("cross-app translation parity", () => {
  for (const locale of LOCALES) {
    it(`${locale}: shared keys are identical and asymmetries are exactly the allowlist`, () => {
      const { webMessages, mobile } = catalogsByLocale[locale];
      const webKeys = new Set(Object.keys(webMessages));
      const mobileKeys = new Set(Object.keys(mobile));

      const webOnly = [...webKeys].filter((key) => !mobileKeys.has(key)).sort();
      const expectedWebOnly = [
        ...[...webKeys].filter((key) =>
          Object.keys(WEB_ONLY_NAMESPACES).some((namespace) => key.startsWith(`${namespace}.`)),
        ),
        ...WEB_ONLY_PROFILE_QUICK_LINKS,
      ].sort();
      expect(webOnly).toEqual(expectedWebOnly);
      for (const [namespace, count] of Object.entries(WEB_ONLY_NAMESPACES)) {
        expect(webOnly.filter((key) => key.startsWith(`${namespace}.`)).length).toBe(count);
      }

      const mobileOnly = [...mobileKeys].filter((key) => !webKeys.has(key)).sort();
      const expectedMobileOnly = [
        ...[...mobileKeys].filter((key) =>
          Object.keys(MOBILE_ONLY_NAMESPACES).some((namespace) => key.startsWith(`${namespace}.`)),
        ),
        "profile.quickLinks",
      ].sort();
      expect(mobileOnly).toEqual(expectedMobileOnly);
      for (const [namespace, count] of Object.entries(MOBILE_ONLY_NAMESPACES)) {
        expect(mobileOnly.filter((key) => key.startsWith(`${namespace}.`)).length).toBe(count);
      }

      const differing = [...webKeys]
        .filter((key) => mobileKeys.has(key) && webMessages[key] !== mobile[key])
        .sort();
      expect(differing).toEqual([]);
    });

    it(`${locale}: profile.quickLinks copy matches profile.quickLinksTitle in both apps`, () => {
      const { webMessages, mobile } = catalogsByLocale[locale];
      expect(mobile["profile.quickLinks"]).toBe(webMessages["profile.quickLinksTitle"]);
      expect(mobile["profile.quickLinksTitle"]).toBe(webMessages["profile.quickLinksTitle"]);
    });

    it(`${locale}: web standalone catalog equals web messages plus marketing only`, () => {
      const { webMessages, webStandalone, mobile } = catalogsByLocale[locale];
      const webKeys = new Set(Object.keys(webMessages));
      const standaloneOnly = Object.keys(webStandalone)
        .filter((key) => !webKeys.has(key))
        .sort();
      expect(standaloneOnly.length).toBe(49);
      expect(standaloneOnly.every((key) => key.startsWith("marketing."))).toBe(true);
      const differing = [...webKeys]
        .filter((key) => webStandalone[key] !== webMessages[key])
        .sort();
      expect(differing).toEqual([]);
      expect(standaloneOnly.filter((key) => webStandalone[key] !== mobile[key])).toEqual([]);
    });
  }

  it("keeps en/fr/ar complete and non-empty in every catalog", () => {
    for (const name of ["webMessages", "webStandalone", "mobile"] as const) {
      const referenceKeys = Object.keys(catalogsByLocale.en[name]).sort();
      expect(referenceKeys.length).toBeGreaterThan(0);
      for (const locale of LOCALES) {
        const catalog = catalogsByLocale[locale][name];
        expect({ catalog: name, locale, keys: Object.keys(catalog).sort() }).toEqual({
          catalog: name,
          locale,
          keys: referenceKeys,
        });
        expect(Object.values(catalog).filter((value) => !value)).toEqual([]);
      }
    }
  });

  it("keeps every SurfaceMessageKeys union in step with its en catalog", () => {
    const webKeys = new Set(Object.keys(catalogsByLocale.en.webMessages));
    for (const path of [
      "apps/web/src/lib/translations.ts",
      "apps/web/src/lib/translations.server.ts",
      "apps/web/src/lib/translations.standalone.ts",
    ]) {
      expect({ path, keys: [...unionKeySet(path)].sort() }).toEqual({
        path,
        keys: [...webKeys].sort(),
      });
    }
    const mobileKeys = new Set(Object.keys(catalogsByLocale.en.mobile));
    expect([...unionKeySet("apps/mobile/src/lib/translations.ts")].sort()).toEqual(
      [...mobileKeys].sort(),
    );
  });
});
