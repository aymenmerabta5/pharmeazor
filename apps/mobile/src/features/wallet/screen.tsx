import type * as React from "react";
import { Redirect } from "expo-router";

/**
 * The former wallet tab route, kept as a deep-link alias.
 *
 * Wallet and billing showed the same balance, plan, providers, subscriptions,
 * invoices, and manual top-up, so the tab screen consolidated into the single
 * mobile-native billing destination at `/billing`. Existing links to `/wallet`
 * keep working through this redirect.
 */
export function WalletScreen(): React.JSX.Element {
  return <Redirect href="/billing" />;
}
