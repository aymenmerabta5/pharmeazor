import { createAuthClient } from "better-auth/react";
import { expoClient } from "@better-auth/expo/client";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { adminClient, twoFactorClient, magicLinkClient } from "better-auth/client/plugins";
import { resolveMobileApiOrigin } from "../adapters/mobile-api-origin";
import {
  authenticatePasskeyCeremony,
  registerPasskeyCeremony,
  type PasskeyCeremonyDeps,
  type PasskeyCeremonyResult,
} from "../adapters/passkey-ceremony";

/**
 * Keychain options for the stored session cookie.
 *
 * `AFTER_FIRST_UNLOCK` keeps the cookie readable for background refreshes once
 * the device has been unlocked after a reboot. `WHEN_UNLOCKED` would break those
 * refreshes while the screen is locked, and `requireAuthentication` would prompt
 * for biometrics on every silent read, so neither is used here. The session
 * cookie is still guarded by the OS keychain; this only chooses when it is
 * accessible.
 */
const secureStoreOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

/**
 * Web fallback for the session storage.
 *
 * `expo-secure-store` has no web implementation (it resolves to an empty
 * shim), and the Expo web target is what the end-to-end suite drives. The
 * browser keeps the same cookie in localStorage, which is the standard, still
 * origin-scoped choice for web; native builds keep the OS keychain below.
 */
function createWebStorage(): Pick<
  typeof SecureStore,
  "getItem" | "getItemAsync" | "setItem" | "setItemAsync"
> {
  const read = (key: string): string | null =>
    typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  const write = (key: string, value: string): void => {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  };
  return {
    getItem: read,
    getItemAsync: async (key) => read(key),
    setItem: write,
    setItemAsync: async (key, value) => write(key, value),
  };
}

const secureStorage: Pick<
  typeof SecureStore,
  "getItem" | "getItemAsync" | "setItem" | "setItemAsync"
> =
  Platform.OS === "web"
    ? createWebStorage()
    : {
        getItem: (key: string) => SecureStore.getItem(key, secureStoreOptions),
        getItemAsync: (key: string) => SecureStore.getItemAsync(key, secureStoreOptions),
        setItem: (key: string, value: string) =>
          SecureStore.setItem(key, value, secureStoreOptions),
        setItemAsync: (key: string, value: string) =>
          SecureStore.setItemAsync(key, value, secureStoreOptions),
      };

export const authClient = createAuthClient({
  baseURL: resolveMobileApiOrigin(),
  plugins: [
    twoFactorClient(),
    magicLinkClient(),

    adminClient(),
    expoClient({
      scheme: "pharmeazor",
      storagePrefix: "pharmeazor",
      storage: secureStorage,
    }),
  ],
});

import {
  IDENTITY_OAUTH_PROVIDERS,
  isIdentityOAuthProvider,
  type IdentityOAuthProvider,
} from "./auth-model";
export {
  IDENTITY_OAUTH_PROVIDERS,
  isIdentityOAuthProvider,
  isIdentityRecentAuthenticationError,
} from "./auth-model";
export type { IdentityOAuthProvider } from "./auth-model";
export {
  createSignInSchema,
  createSignUpSchema,
  createEmailSchema,
  createResetPasswordSchema,
  createProfileSchema,
  createChangePasswordSchema,
  createRequiredPasswordSchema,
  createTotpSchema,
  createTwoFactorChallengeSchema,
} from "./auth-validation";
export type { EmailPasswordMessages, NameMessages } from "./auth-validation";

/**
 * Ceremonies run natively via `react-native-passkey` (lazy-loaded, so Expo Go
 * surfaces an unsupported error instead of crashing) and via the browser
 * WebAuthn API on the Expo web target — see `@/adapters/passkey-ceremony`. The pinned
 * Better Auth passkey client still hard-wires `@simplewebauthn/browser` with
 * no injection point, so the split generate -> ceremony -> verify flow is
 * driven here over the auth client's own `$fetch` (Expo cookie store).
 *
 * A device ceremony can only complete when the operator has supplied the
 * real values: server `PASSKEY_NATIVE_ORIGINS` (the shipped Android signing
 * hash), `/.well-known/assetlinks.json` fingerprints,
 * `/.well-known/apple-app-site-association` Team ID + app id, the matching
 * iOS `webcredentials` associated domain (see `app.config.ts`), and a
 * development/production build — never Expo Go, and never a localhost origin
 * for Android attestation.
 */
export const identityPasskeyCapability = Object.freeze({
  status: "supported",
  database: "postgres",
  target: "expo",
  operationIds: [
    "identity.passkey.authenticate",
    "identity.passkey.delete",
    "identity.passkey.list",
    "identity.passkey.register",
    "identity.passkey.rename",
  ],
  acceptanceOperationIds: [
    "identity.passkey.authenticate.v1",
    "identity.passkey.delete.v1",
    "identity.passkey.list.v1",
    "identity.passkey.register.v1",
    "identity.passkey.rename.v1",
  ],
  unsupportedOperationIds: [] as string[],
  reason:
    "Native WebAuthn ceremonies run via react-native-passkey in a development build (not Expo Go) and via browser WebAuthn on the Expo web target; completing a device ceremony additionally requires the operator-supplied native origins, asset-links fingerprints, and iOS Team ID/app id (see passkey-ceremony).",
} as const);
export const identityClientCapabilities = Object.freeze({
  emailPassword: true,
  oauthProviders: IDENTITY_OAUTH_PROVIDERS,
  passkey: identityPasskeyCapability,
});

export interface IdentityEmailFlowResult {
  data?: unknown;
  error?: { message?: string } | null;
}

interface CaptchaFetchOptions {
  headers: { "x-captcha-response": string };
}

/**
 * Attaches the Cloudflare Turnstile token to a Better Auth request.
 *
 * The captcha plugin reads `x-captcha-response`; omitting it leaves the
 * request untouched so a deployment without Turnstile keys keeps working.
 */
function withCaptcha<T extends object>(
  input: T,
  captchaToken: string | undefined,
): T | (T & { fetchOptions: CaptchaFetchOptions }) {
  if (!captchaToken) return input;
  return { ...input, fetchOptions: { headers: { "x-captcha-response": captchaToken } } };
}

interface IdentityEmailFlowClient {
  signIn: {
    magicLink(input: {
      email: string;
      callbackURL: string;
      fetchOptions?: CaptchaFetchOptions;
    }): Promise<IdentityEmailFlowResult>;
  };
  sendVerificationEmail(input: {
    email: string;
    callbackURL: string;
    fetchOptions?: CaptchaFetchOptions;
  }): Promise<IdentityEmailFlowResult>;
}

const identityEmailFlowClient = authClient as typeof authClient & IdentityEmailFlowClient;

export interface IdentityPasskeyResult {
  data: unknown;
  error: { code?: string; message?: string; status?: number; statusText?: string } | null;
}

interface PasskeyEndpointFetchOptions {
  method?: string;
  body?: Record<string, unknown>;
  query?: Record<string, string>;
  signal?: AbortSignal;
  throw?: boolean;
}

interface PasskeyEndpointClient {
  $fetch(path: string, options?: PasskeyEndpointFetchOptions): Promise<IdentityPasskeyResult>;
}

const passkeyEndpointClient = authClient as unknown as PasskeyEndpointClient;

function passkeyCeremonyDeps(): PasskeyCeremonyDeps {
  return {
    fetch: passkeyEndpointClient.$fetch as PasskeyCeremonyDeps["fetch"],
    platformOs: Platform.OS,
  };
}

/**
 * Passkeys over the auth client's own fetch (the Expo cookie store carries
 * the session and the signed challenge cookie), instead of the browser
 * `@better-auth/passkey` client, whose import would drag
 * `@simplewebauthn/browser` into the native bundle. The ceremony step itself
 * lives in `@/adapters/passkey-ceremony`; this object only binds it to the client.
 */
export const identityPasskeyClient = Object.freeze({
  supported: true as const,
  ceremonySupported: true as const,
  capability: identityPasskeyCapability,
  register(input: { name?: string } = {}): Promise<IdentityPasskeyResult> {
    return registerPasskeyCeremony(passkeyCeremonyDeps(), input) as Promise<IdentityPasskeyResult>;
  },
  async authenticate(): Promise<IdentityPasskeyResult> {
    const result = (await authenticatePasskeyCeremony(
      passkeyCeremonyDeps(),
    )) as PasskeyCeremonyResult;
    if (!result.error) {
      // Mirror the pinned web client: a verified authentication refreshes the
      // session signal so `useSession` observes the new cookie immediately.
      (authClient as unknown as { $store?: { notify(signal: string): void } }).$store?.notify(
        "$sessionSignal",
      );
    }
    return result as IdentityPasskeyResult;
  },
  list(options: { signal?: AbortSignal } = {}): Promise<IdentityPasskeyResult> {
    return passkeyEndpointClient.$fetch("/passkey/list-user-passkeys", {
      method: "GET",
      signal: options.signal,
      throw: false,
    });
  },
  rename(input: { id: string; name: string }): Promise<IdentityPasskeyResult> {
    return passkeyEndpointClient.$fetch("/passkey/update-passkey", {
      method: "POST",
      body: input,
      throw: false,
    });
  },
  delete(input: { id: string }): Promise<IdentityPasskeyResult> {
    return passkeyEndpointClient.$fetch("/passkey/delete-passkey", {
      method: "POST",
      body: input,
      throw: false,
    });
  },
});

export const identityClient = Object.freeze({
  capabilities: identityClientCapabilities,
  passkeys: identityPasskeyClient,
  useSession() {
    return authClient.useSession();
  },
  signInWithEmail(input: {
    email: string;
    password: string;
    callbackURL?: string;
    captchaToken?: string;
  }) {
    const { captchaToken, ...credentials } = input;
    return authClient.signIn.email(withCaptcha(credentials, captchaToken));
  },
  signUpWithEmail(input: {
    name: string;
    email: string;
    password: string;
    callbackURL?: string;
    captchaToken?: string;
  }) {
    const { captchaToken, ...credentials } = input;
    return authClient.signUp.email(withCaptcha(credentials, captchaToken));
  },

  signInWithOAuth(input: { provider: IdentityOAuthProvider; callbackURL: string }) {
    if (!isIdentityOAuthProvider(input.provider)) {
      throw new TypeError("Unsupported OAuth provider");
    }
    return authClient.signIn.social(input);
  },
  requestPasswordReset(input: { email: string; redirectTo: string; captchaToken?: string }) {
    const { captchaToken, ...request } = input;
    return authClient.requestPasswordReset(withCaptcha(request, captchaToken));
  },
  requestMagicLink(input: { email: string; callbackURL: string; captchaToken?: string }) {
    const { captchaToken, ...request } = input;
    return identityEmailFlowClient.signIn.magicLink(withCaptcha(request, captchaToken));
  },
  requestEmailVerification(input: { email: string; callbackURL: string; captchaToken?: string }) {
    const { captchaToken, ...request } = input;
    return identityEmailFlowClient.sendVerificationEmail(withCaptcha(request, captchaToken));
  },
  resetPassword(input: { newPassword: string; token: string }) {
    return authClient.resetPassword(input);
  },

  updateProfile(input: { name: string }) {
    return authClient.updateUser(input);
  },
  changePassword(input: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions: boolean;
  }) {
    return authClient.changePassword(input);
  },
  enableTwoFactor(input: { password: string }) {
    return authClient.twoFactor.enable(input);
  },
  verifyTwoFactor(input: { code: string; trustDevice: boolean }) {
    return authClient.twoFactor.verifyTotp(input);
  },
  verifyBackupCode(input: { code: string; trustDevice: boolean }) {
    return authClient.twoFactor.verifyBackupCode(input);
  },
  disableTwoFactor(input: { password: string }) {
    return authClient.twoFactor.disable(input);
  },

  deleteAccount(input?: { password: string }) {
    // OAuth-only accounts omit a password; Better Auth then requires a recent session.
    return authClient.deleteUser(input ?? {});
  },
});
