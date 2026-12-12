import { useRouter, type Href } from "expo-router";
import { safeRedirectPath } from "./redirect-path";

/**
 * Post-authentication destinations.
 *
 * The assistant gates itself from the live entitlement: an administrator or a
 * subscriber is admitted and an unsubscribed account sees the plan boundary in
 * place, so every successful authentication lands there directly — unless the
 * visitor was deep-linked and the route kept the intended destination in
 * `redirect`, which is honoured (validated) instead. The 2FA challenge keeps
 * carrying it through, exactly as the web flow does.
 */
export const POST_AUTH_LANDING = "/assistant" as const;

export function useAuthNavigation(redirect?: string | string[] | null) {
  const router = useRouter();
  const safeRedirect = safeRedirectPath(Array.isArray(redirect) ? redirect[0] : redirect);
  const landingPath = (safeRedirect ?? POST_AUTH_LANDING) as Href;
  return {
    landing: () => router.replace(landingPath),
    afterSignIn: (twoFactor: boolean) => {
      if (twoFactor) {
        router.replace(
          safeRedirect ? { pathname: "/2fa", params: { redirect: safeRedirect } } : "/2fa",
        );
        return;
      }
      router.replace(landingPath);
    },
    afterTwoFactor: () => router.replace(landingPath),
    afterSignUp: (hasSession: boolean) =>
      router.replace(hasSession ? POST_AUTH_LANDING : "/auth/verify-email"),
    afterPasswordReset: () =>
      router.replace({ pathname: "/auth/sign-in", params: { reset: "success" } }),
  };
}
