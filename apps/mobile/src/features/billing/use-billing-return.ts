import * as React from "react";
import { useLocalSearchParams } from "expo-router";
import { useTranslations } from "@/lib/i18n";

/** The provider-return banner shown on the billing screen, when there is one. */
export interface BillingReturnBanner {
  readonly title: string;
  readonly description: string;
}

/**
 * The `?checkout=` return on the billing screen.
 *
 * A legacy provider return can still land here with `?checkout=`: confirm the
 * outcome and refresh the snapshot once per value.
 */
export function useBillingReturn(refresh: () => void): BillingReturnBanner | null {
  const t = useTranslations("billing");
  const params = useLocalSearchParams<{ checkout?: string | string[] }>();
  const checkoutParam = Array.isArray(params.checkout) ? params.checkout[0] : params.checkout;
  const refreshRef = React.useRef(refresh);
  React.useEffect(() => {
    refreshRef.current = refresh;
  });
  React.useEffect(() => {
    if (checkoutParam) refreshRef.current();
  }, [checkoutParam]);
  return checkoutParam === "cancel"
    ? { title: t("checkoutCancelledTitle"), description: t("checkoutCancelledDescription") }
    : checkoutParam === "success" || checkoutParam === "return"
      ? { title: t("checkoutReturnTitle"), description: t("checkoutReturnDescription") }
      : null;
}
