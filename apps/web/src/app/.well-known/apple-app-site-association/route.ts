import { env } from "@repo/config/server";

/**
 * Apple App Site Association for native passkeys (`webcredentials`).
 *
 * The operator MUST supply the real `<Apple Team ID>.<bundle identifier>`
 * for the shipped iOS build via PASSKEY_IOS_APP_ID; unset, this serves an
 * empty (valid JSON) object and iOS passkey ceremonies cannot complete in a
 * development build (Expo Go never satisfies the association either).
 */
export function GET(): Response {
  const appId = env.PASSKEY_IOS_APP_ID?.trim();
  const body =
    appId && !appId.startsWith("REPLACE_WITH") ? { webcredentials: { apps: [appId] } } : {};
  return Response.json(body, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
