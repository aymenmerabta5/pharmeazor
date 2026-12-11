import Constants from "expo-constants";
import { Platform } from "react-native";
import { env } from "@repo/config/expo";
import { resolveTrustedApiUrl, withDevelopmentHost } from "../adapters/api-origin";

/**
 * The one API origin for the mobile app's auth, API and document transports.
 *
 * The configured value is validated first (HTTPS everywhere except loopback).
 * On the web target the browser origin is the app's own page, so the URL is
 * used as configured. On a native development build a loopback URL names the
 * phone, not the machine running the API: Expo's host URI carries the actual
 * development host, so the loopback host is replaced by it. A shipped build
 * has no host URI and keeps its configured origin unchanged.
 */
export function resolveMobileApiOrigin(): string {
  const trusted = resolveTrustedApiUrl([env.EXPO_PUBLIC_API_URL, env.EXPO_PUBLIC_APP_URL]);
  if (Platform.OS === "web") return trusted;
  return withDevelopmentHost(trusted, Constants.expoConfig?.hostUri);
}
