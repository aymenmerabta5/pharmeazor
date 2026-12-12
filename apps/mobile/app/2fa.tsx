import type * as React from "react";
import { useLocalSearchParams } from "expo-router";
import { TwoFactorScreen } from "@/features/auth/two-factor-screen";
import { useTwoFactorEnrolment } from "@/features/auth/use-two-factor-enrolment";
export default function TwoFactorRoute(): React.JSX.Element {
  // The TOTP enrolment payload comes from an in-memory store, never the URL.
  const totpUri = useTwoFactorEnrolment();
  // `redirect` is the destination sign-in was carrying; it is validated again
  // when the challenge completes before anything navigates there.
  const params = useLocalSearchParams<{ redirect?: string | string[] }>();
  const redirect = Array.isArray(params.redirect) ? params.redirect[0] : params.redirect;
  return <TwoFactorScreen totpUri={totpUri} redirect={redirect} />;
}
