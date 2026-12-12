/**
 * A post-authentication destination is only ever a same-origin relative path.
 *
 * The value travels in the query string, so it is untrusted: `//host` and
 * `/\host` are protocol-relative once a browser normalises them, and anything
 * carrying a scheme is an absolute URL. Everything else is rejected and the
 * caller falls back to its default destination.
 */
export function safeRedirectPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/")) return null;
  if (value.startsWith("//") || value.includes("\\")) return null;
  for (const character of value) {
    if (character.charCodeAt(0) < 0x20) return null;
  }
  return value;
}
