const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * One date-time rendering for the settings surface.
 *
 * The same instant was shown as a date, as a default locale string, and as a
 * medium date-time depending on the card. Every settings card now formats
 * through this helper with explicit options, so the locale decides the order
 * and the wording while the shape stays consistent.
 */
export function formatDateTime(value: string | number | Date, locale: string): string {
  let formatter = formatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
    formatters.set(locale, formatter);
  }
  return formatter.format(new Date(value));
}
