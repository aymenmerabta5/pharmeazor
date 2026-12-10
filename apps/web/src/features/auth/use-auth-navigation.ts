"use client";
import { useRouter } from "next/navigation";

export function useAuthNavigation() {
  const router = useRouter();
  return {
    dashboard: () => router.push("/dashboard"),
    // `/agent` decides access from the live session: an administrator or a
    // subscriber is admitted, an unsubscribed account is sent to the plans, and
    // an anonymous visitor to sign-in. Successful authentication lands there
    // directly instead of taking the landing-page hop.
    afterSignIn: (twoFactor: boolean) => router.push(twoFactor ? "/2fa" : "/agent"),
    afterSignUp: (hasSession: boolean) => router.push(hasSession ? "/" : "/auth/verify-email"),
    afterPasswordReset: () => router.push("/auth/sign-in?reset=success"),
  };
}
