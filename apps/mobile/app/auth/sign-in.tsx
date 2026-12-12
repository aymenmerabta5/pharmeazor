import type * as React from "react";
import { useLocalSearchParams } from "expo-router";
import { SignInScreen } from "@/features/auth/sign-in-screen";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * `reset=success` is set by the recovery flow after a completed password
 * reset. `redirect` is the validated-in-navigation destination a guard or a
 * share link named; it is honoured after sign-in (and through 2FA).
 */
export default function SignInRoute(): React.JSX.Element {
  const params = useLocalSearchParams<{
    reset?: string | string[];
    redirect?: string | string[];
  }>();
  return (
    <SignInScreen
      resetSuccess={first(params.reset) === "success"}
      redirect={first(params.redirect)}
    />
  );
}
