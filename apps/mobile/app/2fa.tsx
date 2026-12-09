import type * as React from "react";
import { TwoFactorScreen } from "@/features/auth/two-factor-screen";
import { useTwoFactorEnrolment } from "@/features/auth/use-two-factor-enrolment";
export default function TwoFactorRoute(): React.JSX.Element {
  // The TOTP enrolment payload comes from an in-memory store, never the URL.
  const totpUri = useTwoFactorEnrolment();
  return <TwoFactorScreen totpUri={totpUri} />;
}
