/** Currency label for a DZD amount stored in minor units. */
export function money(minor: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "DZD" }).format(minor / 100);
}
