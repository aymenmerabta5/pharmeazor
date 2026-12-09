import type enMessages from "../i18n/messages/en.json";

export const locales = ["en", "fr", "ar"] as const;
export type Locale = (typeof locales)[number];
export type LocaleDirection = "ltr" | "rtl";
type Messages = typeof enMessages;
type TranslationPath<Value> = {
  [Key in keyof Value & string]: Value[Key] extends string
    ? Key
    : Value[Key] extends Record<string, unknown>
      ? `${Key}.${TranslationPath<Value[Key]>}`
      : never;
}[keyof Value & string];
export type TranslationKey = TranslationPath<Messages>;
export type TranslationNamespace = keyof Messages & string;
export type NamespaceTranslationKey<Namespace extends TranslationNamespace> = TranslationPath<
  Messages[Namespace]
>;
export type NamespaceTranslate<Namespace extends TranslationNamespace> = (
  key: NamespaceTranslationKey<Namespace>,
  values?: TranslationValues,
) => string;
export type TranslationValues = Readonly<Record<string, string | number>>;

/**
 * Catalogs are loaded on demand: the type comes from the English file, but the
 * runtime only holds the fallback and the locale the person is using.
 */
const loaders = {
  en: () => import("../i18n/messages/en.json"),
  fr: () => import("../i18n/messages/fr.json"),
  ar: () => import("../i18n/messages/ar.json"),
} satisfies Record<Locale, () => Promise<unknown>>;

const messagesByLocale = new Map<Locale, Messages>();

async function loadMessages(locale: Locale): Promise<Messages> {
  const loaded: unknown = await loaders[locale]();
  // Metro's JSON interop exposes the object as the module default; accept the
  // namespace itself as well so the loader does not depend on that detail.
  const module = loaded as { default?: unknown };
  return (module.default ?? loaded) as Messages;
}

/** Load the fallback catalog and the requested locale, once each. */
export async function loadLocaleMessages(locale: Locale): Promise<void> {
  for (const candidate of ["en", locale] as const) {
    if (messagesByLocale.has(candidate)) continue;
    messagesByLocale.set(candidate, await loadMessages(candidate));
  }
}

export const localeDirection: Readonly<Record<Locale, LocaleDirection>> = {
  en: "ltr",
  fr: "ltr",
  ar: "rtl",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && locales.some((locale) => locale === value);
}

function messageAt(messages: Messages, key: string): string | undefined {
  let value: unknown = messages;
  for (const segment of key.split(".")) {
    if (!value || typeof value !== "object") return undefined;
    value = Reflect.get(value, segment);
  }
  return typeof value === "string" ? value : undefined;
}

function interpolate(message: string, values?: TranslationValues): string {
  if (!values) return message;
  return message.replace(/\{([a-zA-Z0-9_]+)\}/g, (token, key: string) =>
    key in values ? String(values[key]) : token,
  );
}

export function translate(locale: Locale, key: TranslationKey, values?: TranslationValues): string {
  const localized = messagesByLocale.has(locale)
    ? messageAt(messagesByLocale.get(locale)!, key)
    : undefined;
  const fallback = messagesByLocale.has("en")
    ? messageAt(messagesByLocale.get("en")!, key)
    : undefined;
  return interpolate(localized ?? fallback ?? key, values);
}

export interface PlatformI18nContext {
  locale: Locale;
  direction: LocaleDirection;
  setLocale(locale: Locale): Promise<void>;
  t(key: TranslationKey, values?: TranslationValues): string;
}
