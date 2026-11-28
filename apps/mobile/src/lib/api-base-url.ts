import { Platform } from "react-native";
import { env } from "@repo/config/expo";
import { authClient } from "./auth-client";

/**
 * The configured web origin, validated before it is used.
 *
 * Mobile clients are distributed as builds, so a malformed environment value
 * must fail loudly at first use instead of quietly sending credentials to an
 * unexpected host.
 */
export function resolveMobileApiBaseUrl(): string {
  for (const value of [env.EXPO_PUBLIC_API_URL, env.EXPO_PUBLIC_APP_URL]) {
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !parsed.username &&
        !parsed.password
      ) {
        return parsed.toString().replace(/\/$/, "");
      }
    } catch {}
  }
  throw new Error("EXPO_PUBLIC_API_URL must be a trusted HTTP(S) API URL");
}

/**
 * Headers for a project-owned route handler.
 *
 * On a device the Better Auth cookie travels explicitly, exactly like the oRPC
 * link; on Expo web the browser already sends it with `credentials: include`.
 */
export async function mobileRouteHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (Platform.OS === "web") return headers;
  const cookie = await authClient.getCookie();
  headers["x-ghostinit-native-client"] = "expo";
  if (cookie) headers.cookie = cookie;
  return headers;
}
