import { Platform } from "react-native";
import { authClient } from "./auth-client";
import { trustedApiUrl } from "../adapters/api-origin";
import { createEveClient, EveClientError, type EveTransport } from "./eve-protocol";
import { env } from "@repo/config/expo";

function configuredApplicationOrigin(): string {
  const configured =
    trustedApiUrl(env.EXPO_PUBLIC_API_URL) ?? trustedApiUrl(env.EXPO_PUBLIC_APP_URL);
  if (!configured) {
    throw new EveClientError(
      "EXPO_PUBLIC_API_URL must be HTTPS, or a loopback HTTP development origin.",
    );
  }
  return new URL(configured).origin;
}

async function nativeHeaders(origin: string, method: "GET" | "POST"): Promise<Headers> {
  const headers = new Headers({ Accept: "application/json, application/x-ndjson" });
  if (method === "POST") headers.set("Content-Type", "application/json");
  if (Platform.OS !== "web") {
    const cookie = await authClient.getCookie();
    if (!cookie) throw new EveClientError("Sign in before using Eve.", 401);
    headers.set("Cookie", cookie);
    // Native fetch has no browser origin. Assert the configured application
    // origin so the Next-hosted facade can apply the same CSRF boundary.
    headers.set("Origin", origin);
    headers.set("Sec-Fetch-Site", "same-origin");
  }
  return headers;
}

const transport: EveTransport = {
  async request(path, input) {
    const origin = configuredApplicationOrigin();
    if (
      Platform.OS === "web" &&
      typeof window !== "undefined" &&
      window.location.origin !== origin
    ) {
      throw new EveClientError("Expo web must use the same origin as EXPO_PUBLIC_API_URL.");
    }
    return await fetch(new URL(path, origin).toString(), {
      method: input.method,
      headers: await nativeHeaders(origin, input.method),
      ...(input.body === undefined ? {} : { body: input.body }),
      credentials: "include",
      redirect: "manual",
      signal: input.signal,
    });
  },
};

export const eveClient = createEveClient(transport);
export type {
  EveInvokeOptions,
  EveInvokeResult,
  EveMessageContent,
  EveMessageFilePart,
  EveMessagePart,
  EveMessageTextPart,
  EveSessionCursor,
} from "./eve-protocol";
