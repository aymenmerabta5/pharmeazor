import { formatBillingBalanceAmount } from "@/lib/billing-money";

/**
 * Checkout still reads the balance through the wallet name. The wallet screen
 * itself consolidated into billing, so only this formatter remains here.
 */
export function formatWalletAmount(minor: number, locale: string): string {
  return formatBillingBalanceAmount(minor, locale);
}
