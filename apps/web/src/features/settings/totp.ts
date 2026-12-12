/**
 * The shared secret inside an `otpauth://` enrolment URI.
 *
 * Authenticator apps import the URI, but a user who cannot scan or paste it
 * still needs the key to type in by hand. The URI is the only source the server
 * returns, so the secret is read from its query rather than kept separately.
 */
export function totpSecret(uri: string): string | null {
  try {
    const secret = new URL(uri).searchParams.get("secret");
    return secret && secret.trim() ? secret.trim() : null;
  } catch {
    return null;
  }
}
