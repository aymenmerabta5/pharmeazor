import { useEffect, useState } from "react";
import { clearTwoFactorEnrolment, peekTwoFactorEnrolment } from "./two-factor-enrolment";

/**
 * Reads the in-memory TOTP enrolment payload once, then clears it.
 *
 * A double-invoked render initializer is harmless because the read does not
 * mutate; the effect clears the payload after the screen mounts.
 */
export function useTwoFactorEnrolment(): string {
  const [totpUri] = useState(() => peekTwoFactorEnrolment() ?? "");
  useEffect(() => {
    clearTwoFactorEnrolment();
  }, []);
  return totpUri;
}
