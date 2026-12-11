import type * as React from "react";
import { useSignInForm } from "./use-sign-in-form";
import { SignInForm } from "./components/sign-in-form";
export function SignInScreen({
  resetSuccess = false,
}: {
  resetSuccess?: boolean;
}): React.JSX.Element {
  const state = useSignInForm();
  return <SignInForm state={state} resetSuccess={resetSuccess} />;
}
