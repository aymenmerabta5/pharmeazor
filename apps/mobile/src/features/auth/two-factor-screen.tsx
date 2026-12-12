import type * as React from "react";
import { useTwoFactorForm } from "./use-two-factor-form";
import { TwoFactorForm } from "./components/two-factor-form";
export function TwoFactorScreen({
  totpUri,
  redirect,
}: {
  totpUri: string;
  /** Validated post-auth destination carried through sign-in, if any. */
  redirect?: string;
}): React.JSX.Element {
  const state = useTwoFactorForm(redirect);
  return <TwoFactorForm state={state} totpUri={totpUri} />;
}
