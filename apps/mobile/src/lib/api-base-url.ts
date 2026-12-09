import { Platform } from "react-native";
import { env } from "@repo/config/expo";
import { resolveTrustedApiUrl } from "../adapters/api-origin";
import { authClient } from "./auth-client";

/**
 * The configured web origin, validated before it is used.
 *
 * Mobile clients are distributed as builds, so a malformed environment value
 * must fail loudly at first use instead of quietly sending credentials to an
 * unexpected host.
 */
export function resolveMobileApiBaseUrl(): string {
  return resolveTrustedApiUrl([env.EXPO_PUBLIC_API_URL, env.EXPO_PUBLIC_APP_URL]);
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
