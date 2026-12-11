import type { AbstractIntlMessages } from "next-intl";

/**
 * The namespaces client components read through NextIntlClientProvider.
 *
 * Server components resolve messages from the request config, so a namespace
 * that only appears in server code never needs to cross the RSC boundary.
 * Keep this list in step with `useSurfaceTranslations`/`useTranslations` in
 * `"use client"` modules; the web test suite checks it against the source.
 */
export const CLIENT_MESSAGE_NAMESPACES = [
  "adminUsers",
  "agent",
  "auth",
  "billing",
  "checkout",
  "common",
  "dashboard",
  "errors",
  "header",
  "home",
  "localeSwitcher",
  "messaging",
  "pricing",
  "profile",
  "recovery",
  "settings",
  "theme",
  "workspace",
] as const;

/** Drop server-only namespaces before serializing messages to the client. */
export function clientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  const selected: AbstractIntlMessages = {};
  for (const namespace of CLIENT_MESSAGE_NAMESPACES) {
    const value = messages[namespace];
    if (value !== undefined) selected[namespace] = value;
  }
  return selected;
}
