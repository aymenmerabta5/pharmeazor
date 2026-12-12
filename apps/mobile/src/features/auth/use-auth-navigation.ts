import { useRouter } from "expo-router";

/**
 * The single post-auth destination.
 *
 * The assistant gates itself from the live entitlement: an administrator or a
 * subscriber is admitted and an unsubscribed account sees the plan boundary in
 * place, so every successful authentication lands there directly.
 */
export const POST_AUTH_LANDING = "/assistant" as const;

export function useAuthNavigation() {
  const router = useRouter();
  return {
    landing: () => router.replace(POST_AUTH_LANDING),
    afterSignIn: (twoFactor: boolean) => router.replace(twoFactor ? "/2fa" : POST_AUTH_LANDING),
    afterSignUp: (hasSession: boolean) =>
      router.replace(hasSession ? POST_AUTH_LANDING : "/auth/verify-email"),
    afterPasswordReset: () =>
      router.replace({ pathname: "/auth/sign-in", params: { reset: "success" } }),
  };
}
