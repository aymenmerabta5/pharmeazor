import { useRouter } from "expo-router";
export function useAuthNavigation() {
  const router = useRouter();
  return {
    dashboard: () => router.replace("/dashboard"),
    // The assistant gates itself from the live entitlement: an administrator or
    // a subscriber is admitted and an unsubscribed account sees the plan
    // boundary in place, so successful authentication lands there directly.
    afterSignIn: (twoFactor: boolean) => router.replace(twoFactor ? "/2fa" : "/agent"),
    afterSignUp: (hasSession: boolean) =>
      router.replace(hasSession ? "/dashboard" : "/auth/verify-email"),
    afterPasswordReset: () =>
      router.replace({ pathname: "/auth/sign-in", params: { reset: "success" } }),
  };
}
