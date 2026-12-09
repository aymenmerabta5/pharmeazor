import { getSessionCookie } from "better-auth/cookies";

/**
 * Whether the request carries a Better Auth session cookie.
 *
 * The cookie name and its secure prefix belong to better-auth, so the check
 * reuses its parser instead of hard-coding a cookie name in a route.
 */
export function hasSessionCookie(headers: Headers): boolean {
  return Boolean(getSessionCookie(headers));
}
