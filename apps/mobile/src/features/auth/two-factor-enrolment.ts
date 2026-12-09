/**
 * In-memory handoff for a TOTP enrolment payload.
 *
 * The secret is never put on disk or in a route URL: a URL can be logged,
 * bookmarked, restored from history or read by another app that claims the
 * scheme. The settings flow publishes it while the enrolment challenge is
 * live, and the two-factor route takes it exactly once.
 *
 * `expo-screen-capture` is not a dependency of this app, so screenshots of the
 * revealed secret cannot be blocked here; the UI keeps it redacted by default
 * instead.
 */
let pendingTotpUri: string | null = null;

export function publishTwoFactorEnrolment(totpUri: string | null): void {
  pendingTotpUri = totpUri;
}

/** Read without clearing, so a double-invoked render initializer is harmless. */
export function peekTwoFactorEnrolment(): string | null {
  return pendingTotpUri;
}

export function clearTwoFactorEnrolment(): void {
  pendingTotpUri = null;
}
