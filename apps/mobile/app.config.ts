import type { ExpoConfig } from "expo/config";

/**
 * Dynamic Expo config layer over the static `app.json` (which stays the base
 * config and is what the smoke test reads).
 *
 * Native passkeys need the iOS `webcredentials` associated domain for the
 * deployed origin. The host depends on the build environment, so it is read
 * here from EXPO_PUBLIC_APP_URL (falling back to EXPO_PUBLIC_API_URL) — the
 * same client-visible variables the runtime origin resolution uses, never a
 * server-only key — and omitted entirely for missing/loopback hosts — a
 * localhost build cannot complete Android/iOS attestation and must not claim
 * an associated domain. The operator must still supply the real
 * PASSKEY_IOS_APP_ID (Team ID + bundle id) served at
 * `/.well-known/apple-app-site-association`, a development build (not Expo
 * Go), and the Android SHA-256 fingerprints in `/.well-known/assetlinks.json`.
 *
 * `react-native-passkey` ships no Expo config plugin (its README configures
 * associated domains / asset links directly), so no plugin entry is added;
 * prebuild derives the iOS entitlement from `associatedDomains` below.
 */
function passkeyAssociatedDomains(): string[] | undefined {
  for (const candidate of [process.env.EXPO_PUBLIC_APP_URL, process.env.EXPO_PUBLIC_API_URL]) {
    if (!candidate) continue;
    let hostname: string;
    try {
      hostname = new URL(candidate).hostname;
    } catch {
      continue;
    }
    if (
      hostname === "localhost" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname.startsWith("127.")
    ) {
      continue;
    }
    return [`webcredentials:${hostname}`];
  }
  return undefined;
}

export default ({ config }: { config: ExpoConfig }): ExpoConfig => {
  const associatedDomains = passkeyAssociatedDomains();
  if (!associatedDomains) return config;
  return {
    ...config,
    ios: {
      ...config.ios,
      associatedDomains,
    },
  };
};
