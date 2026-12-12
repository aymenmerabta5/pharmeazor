import type { QueryAuthScope } from "@/lib/query-client";
export interface SettingsUser {
  id: string;
  email: string;
  name: string | null;
  role?: string | null;
}
export interface IdentitySessionInitialData {
  id: string;
  userId: string;
  createdAt: string;
  authenticatedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  activeOrganizationId?: string | null;
  activeTeamId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}
export interface IdentitySessionsInitialState {
  initialSessions?: IdentitySessionInitialData[];
  initialScope?: QueryAuthScope;
}
export interface PasskeySummary {
  readonly id: string;
  readonly name?: string;
  readonly createdAt: Date | string;
  readonly deviceType: string;
  readonly backedUp: boolean;
}
export type TwoFactorInput = (
  | { kind: "enable" | "disable"; password: string }
  | { kind: "verify"; code: string }
) & { previousEnabled?: boolean };
export type PasskeyInput =
  | { kind: "register"; name?: string }
  | { kind: "rename"; id: string; name: string }
  | { kind: "delete"; id: string };
export type PasskeyDeviceLabelKey = "backedUp" | "deviceBound" | "backupEligible" | "unknownDevice";
/** The device badge a passkey row shows, mirroring the web row's precedence. */
export function passkeyDeviceLabelKey(
  passkey: Pick<PasskeySummary, "backedUp" | "deviceType">,
): PasskeyDeviceLabelKey {
  if (passkey.backedUp) return "backedUp";
  if (passkey.deviceType === "singleDevice") return "deviceBound";
  if (passkey.deviceType === "multiDevice") return "backupEligible";
  return "unknownDevice";
}
/** The name a passkey row shows; a blank server name reads as unnamed. */
export function passkeyDisplayName(passkey: Pick<PasskeySummary, "name">, unnamed: string): string {
  return passkey.name?.trim() ? passkey.name : unnamed;
}
export function identityFailure(error: unknown): Error {
  return new Error("Identity operation failed", { cause: error });
}
export function identityErrorCode(error: unknown): string | undefined {
  const value = error instanceof Error ? error.cause : error;
  return value && typeof value === "object" && "code" in value && typeof value.code === "string"
    ? value.code
    : undefined;
}
const SESSION_BROWSERS = [
  ["Edge", ["edg/", "edge/", "edga/", "edgios/"]],
  ["Opera", ["opr/", "opios/", "opera/"]],
  ["Samsung Internet", ["samsungbrowser/"]],
  ["Firefox", ["firefox/", "fxios/"]],
  ["Chrome", ["chrome/", "chromium/", "crios/"]],
  ["Safari", ["safari/"]],
] as const;
const SESSION_PLATFORMS = [
  ["Android", ["android"]],
  ["iOS", ["iphone", "ipad", "ipod"]],
  ["Windows", ["windows"]],
  ["ChromeOS", ["cros"]],
  ["macOS", ["macintosh", "mac os x"]],
  ["Linux", ["linux"]],
] as const;
/** Display hints for a session's user agent; admission never depends on them. */
export function sessionDevice(userAgent: string | null | undefined): {
  browser: string | null;
  platform: string | null;
} {
  const value = (userAgent ?? "").toLowerCase();
  return {
    browser:
      SESSION_BROWSERS.find(([, tokens]) => tokens.some((token) => value.includes(token)))?.[0] ??
      null,
    platform:
      SESSION_PLATFORMS.find(([, tokens]) => tokens.some((token) => value.includes(token)))?.[0] ??
      null,
  };
}
