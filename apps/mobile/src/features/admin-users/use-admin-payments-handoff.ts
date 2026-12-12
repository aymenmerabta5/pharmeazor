import * as Linking from "expo-linking";
import { env } from "@repo/config/expo";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";

/**
 * The manual payment review queue only exists on the web administration.
 *
 * Mobile has no review tools, so the administrator is handed to the configured
 * web application instead of the mobile billing screen.
 */
export async function openAdminPaymentsWeb(isCurrent: () => boolean): Promise<void> {
  const configured = new URL(env.EXPO_PUBLIC_APP_URL);
  if (
    (configured.protocol !== "https:" && configured.protocol !== "http:") ||
    configured.username ||
    configured.password
  )
    throw new Error("ADMIN_WEB_UNAVAILABLE");
  const url = new URL("/admin/payments", configured).toString();
  if (!(await Linking.canOpenURL(url))) throw new Error("ADMIN_WEB_UNAVAILABLE");
  if (isCurrent()) await Linking.openURL(url);
}

export function useAdminPaymentsHandoff() {
  const handoff = useAuthOwnedMutation((_input: undefined, isCurrent: () => boolean) =>
    openAdminPaymentsWeb(isCurrent),
  );
  return {
    pending: handoff.isPending,
    error: Boolean(handoff.error),
    open: () => {
      void handoff.run(undefined);
    },
  };
}
