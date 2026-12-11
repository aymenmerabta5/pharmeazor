import type * as React from "react";
import { useLocalSearchParams } from "expo-router";
import { SignInScreen } from "@/features/auth/sign-in-screen";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `reset=success` is set by the recovery flow after a completed password reset. */
export default function SignInRoute(): React.JSX.Element {
  const params = useLocalSearchParams<{ reset?: string | string[] }>();
  return <SignInScreen resetSuccess={first(params.reset) === "success"} />;
}
