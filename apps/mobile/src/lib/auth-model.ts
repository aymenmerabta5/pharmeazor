export const IDENTITY_OAUTH_PROVIDERS = ["google", "apple", "github"] as const;
export type IdentityOAuthProvider = (typeof IDENTITY_OAUTH_PROVIDERS)[number];
export function isIdentityOAuthProvider(value: string): value is IdentityOAuthProvider {
  return (IDENTITY_OAUTH_PROVIDERS as readonly string[]).includes(value);
}
export function isIdentityRecentAuthenticationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = Reflect.get(error, "code");
  return code === "SESSION_NOT_FRESH" || code === "SESSION_EXPIRED";
}

export function isEmailNotVerifiedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return Reflect.get(error, "code") === "EMAIL_NOT_VERIFIED";
}

/**
 * Whether the session user is explicitly email-verified.
 *
 * The flag lives on the Better Auth session user and is absent on some
 * payloads; only an explicit `true` counts, mirroring the web auth layout,
 * so an unverified (or unknown) session can still reach verify-email.
 */
export function sessionEmailVerified(user: unknown): boolean {
  if (typeof user !== "object" || user === null || !("emailVerified" in user)) return false;
  return Reflect.get(user, "emailVerified") === true;
}
