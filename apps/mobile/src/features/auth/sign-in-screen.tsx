import type * as React from "react";
import { useSignInForm } from "./use-sign-in-form";
import { SignInForm } from "./components/sign-in-form";
export function SignInScreen({
  resetSuccess = false,
  redirect,
}: {
  resetSuccess?: boolean;
  /** Validated post-auth destination carried by the deep link, if any. */
  redirect?: string;
}): React.JSX.Element {
  const state = useSignInForm(redirect);
  return <SignInForm state={state} resetSuccess={resetSuccess} />;
}
