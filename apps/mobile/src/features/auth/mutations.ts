import { identityClient, identityPasskeyClient } from "@/lib/auth-client";
import type { IdentityOAuthProvider } from "@/lib/auth-model";
import { POST_AUTH_LANDING } from "./use-auth-navigation";

export function signInWithOAuth(provider: IdentityOAuthProvider) {
  return identityClient.signInWithOAuth({ provider, callbackURL: POST_AUTH_LANDING });
}

export interface PasskeySignInResult {
  data?: unknown;
  error?: unknown;
}

/**
 * Feature-detects the passkey client instead of assuming it. The exported
 * Expo passkey surface is capability-only until a native/WebAuthn binding is
 * installed, so `authenticate` may be absent; callers surface the passkey
 * error in that case rather than crashing the email flow.
 */
export function signInWithPasskey(): Promise<PasskeySignInResult> {
  const client = identityPasskeyClient as unknown as {
    authenticate?: () => Promise<PasskeySignInResult>;
  };
  if (typeof client.authenticate !== "function") {
    return Promise.resolve({ data: undefined, error: { message: "passkey-unsupported" } });
  }
  return client.authenticate();
}

export function signInWithEmail(input: { email: string; password: string; captchaToken?: string }) {
  return identityClient.signInWithEmail(input);
}
export function signUpWithEmail(input: {
  name: string;
  email: string;
  password: string;
  captchaToken?: string;
}) {
  return identityClient.signUpWithEmail(input);
}
export function verifyAuthChallenge(
  method: "authenticator" | "backup",
  input: { code: string; trustDevice: boolean },
) {
  return method === "backup"
    ? identityClient.verifyBackupCode(input)
    : identityClient.verifyTwoFactor(input);
}
export function requestPasswordReset(email: string, captchaToken?: string) {
  return identityClient.requestPasswordReset({
    email,
    redirectTo: "/auth/reset-password",
    captchaToken,
  });
}
export function resetPassword(input: { newPassword: string; token: string }) {
  return identityClient.resetPassword(input);
}
export function requestMagicLink(email: string, captchaToken?: string) {
  return identityClient.requestMagicLink({
    email,
    callbackURL: POST_AUTH_LANDING,
    captchaToken,
  });
}
export function requestEmailVerification(email: string, captchaToken?: string) {
  return identityClient.requestEmailVerification({
    email,
    callbackURL: POST_AUTH_LANDING,
    captchaToken,
  });
}

export function enableTwoFactor(password: string) {
  return identityClient.enableTwoFactor({ password });
}
export function verifyTwoFactorSetup(code: string) {
  return identityClient.verifyTwoFactor({ code, trustDevice: false });
}
