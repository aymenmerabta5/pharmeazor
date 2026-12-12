"use client";
import { useRouter } from "next/navigation";
import { safeRedirectPath } from "./redirect-path";

/** The validated destination carried by the current URL, read at navigation time. */
function currentRedirectPath(): string | null {
  if (typeof window === "undefined") return null;
  return safeRedirectPath(new URLSearchParams(window.location.search).get("redirect"));
}

export function useAuthNavigation() {
  const router = useRouter();
  return {
    dashboard: () => router.push("/dashboard"),
    // `/agent` decides access from the live session: an administrator or a
    // subscriber is admitted, an unsubscribed account is sent to the plans, and
    // an anonymous visitor to sign-in. Successful authentication lands there
    // directly instead of taking the landing-page hop, unless the visitor was
    // deep-linked and the proxy kept the intended destination.
    afterSignIn: (twoFactor: boolean) => {
      const redirect = currentRedirectPath();
      if (twoFactor) {
        router.push(redirect ? `/2fa?redirect=${encodeURIComponent(redirect)}` : "/2fa");
        return;
      }
      router.push(redirect ?? "/agent");
    },
    afterTwoFactor: () => router.push(currentRedirectPath() ?? "/dashboard"),
    afterSignUp: (hasSession: boolean) => router.push(hasSession ? "/" : "/auth/verify-email"),
    afterPasswordReset: () => router.push("/auth/sign-in?reset=success"),
  };
}
