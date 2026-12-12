import { env } from "@repo/config/server";

/**
 * Android Digital Asset Links for native passkeys.
 *
 * Served under the BETTER_AUTH_URL origin so Android Credential Manager can
 * bind the shipped app (`app.pharmeazor.mobile`) to this relying party. The
 * operator MUST supply the real signing-certificate SHA-256 fingerprints via
 * PASSKEY_ANDROID_SHA256_FINGERPRINTS (comma-separated hex, colon-separated
 * or plain); unset, this serves an empty (valid JSON) array and Android
 * attestation cannot complete — a localhost dev host never satisfies it.
 */
const ANDROID_PACKAGE = "app.pharmeazor.mobile";

function androidFingerprints(): string[] {
  const raw = env.PASSKEY_ANDROID_SHA256_FINGERPRINTS ?? "";
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0 && !value.startsWith("REPLACE_WITH"))
    .map((value) => value.toUpperCase())
    .map((value) =>
      value.includes(":") || value.length % 2 !== 0
        ? value
        : value.replace(/(.{2})/g, "$1:").replace(/:$/, ""),
    );
}

export function GET(): Response {
  const fingerprints = androidFingerprints();
  const body =
    fingerprints.length === 0
      ? []
      : [
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: {
              namespace: "android_app",
              package_name: ANDROID_PACKAGE,
              sha256_cert_fingerprints: fingerprints,
            },
          },
        ];
  return Response.json(body, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
