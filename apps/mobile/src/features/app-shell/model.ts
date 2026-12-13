export function getInitials(name?: string | null, email?: string | null): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (email) return email.slice(0, 2).toUpperCase();
  return "U";
}

/**
 * A failed session read is not a sign-out.
 *
 * Better Auth keeps no session data when the request fails, which looks exactly
 * like an anonymous visitor. Only that combination is a request failure; a
 * cached session stays usable even when a background refresh errors, and the
 * caller must never grant protected access on the strength of an error.
 */
export function sessionRequestFailed(input: {
  readonly hasSession: boolean;
  readonly error: unknown;
}): boolean {
  return !input.hasSession && Boolean(input.error);
}
