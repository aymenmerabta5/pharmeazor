/**
 * Native + web passkey ceremonies for the mobile app, over the same split
 * flow the pinned Better Auth passkey client drives on web:
 *
 *   register:     GET  /passkey/generate-register-options
 *                 -> ceremony -> POST /passkey/verify-registration
 *   authenticate: GET  /passkey/generate-authenticate-options
 *                 -> ceremony -> POST /passkey/verify-authentication
 *
 * (verified against `@better-auth/passkey@1.7.25` dist: client.mjs performs
 * exactly this sequence with `@simplewebauthn/browser`). The pinned client
 * plugin hard-wires the browser ceremonies with no injection point, so the
 * ceremony step is supplied here instead: `react-native-passkey` on iOS /
 * Android, the browser WebAuthn API (`navigator.credentials`, the same API
 * `@simplewebauthn/browser` wraps) on the Expo web target.
 *
 * Honesty constraints the operator must satisfy for a device ceremony to
 * succeed — none of these can be faked client-side:
 * - a development build (or production build), NOT Expo Go: Expo Go has no
 *   `react-native-passkey` native module and the lazy load below surfaces an
 *   unsupported error instead of crashing.
 * - the server must admit the native origin (`PASSKEY_NATIVE_ORIGINS` with
 *   the real `android:apk-key-hash:<hash>`), and the web origin must serve
 *   `/.well-known/assetlinks.json` / `apple-app-site-association` with the
 *   real Android SHA-256 fingerprints and iOS Team ID + app id.
 * - localhost development cannot complete Android attestation against a
 *   loopback origin; native ceremonies need the deployed HTTPS origin.
 *
 * This module imports nothing from `react-native` at module scope so the pure
 * payload mappers stay unit-testable under bun; the caller injects the
 * platform, the auth-client `$fetch` (which carries the Expo cookie store,
 * including the signed challenge cookie the generate step sets), and
 * optionally the native module loader / browser credentials.
 */

export interface PasskeyCeremonyError {
  code?: string;
  message?: string;
  status?: number;
  statusText?: string;
}

export interface PasskeyCeremonyResult {
  data: unknown;
  error: PasskeyCeremonyError | null;
}

export interface PasskeyCeremonyFetchOptions {
  method?: string;
  body?: Record<string, unknown>;
  query?: Record<string, string>;
}

export type PasskeyCeremonyFetch = (
  path: string,
  options?: PasskeyCeremonyFetchOptions,
) => Promise<PasskeyCeremonyResult>;

/** Structural subset of the server's `RegistrationOptions` JSON. */
export interface PasskeyRegistrationOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout?: number;
  excludeCredentials?: Array<{ type: "public-key"; id: string; transports?: string[] }>;
  authenticatorSelection?: {
    authenticatorAttachment?: "platform" | "cross-platform";
    requireResidentKey?: boolean;
    residentKey?: "discouraged" | "preferred" | "required";
    userVerification?: "discouraged" | "preferred" | "required";
  };
  attestation?: string;
  extensions?: Record<string, unknown>;
}

/** Structural subset of the server's `PublicKeyCredentialRequestOptions` JSON. */
export interface PasskeyAuthenticationOptions {
  challenge: string;
  rpId?: string;
  timeout?: number;
  allowCredentials?: Array<{ type: "public-key"; id: string; transports?: string[] }>;
  userVerification?: "discouraged" | "preferred" | "required";
  extensions?: Record<string, unknown>;
}

/** `react-native-passkey` create request (structural mirror of its types). */
export interface PasskeyCreateRequest {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout?: number;
  excludeCredentials?: Array<{ type: "public-key"; id: string; transports?: string[] }>;
  authenticatorSelection?: PasskeyRegistrationOptions["authenticatorSelection"];
  attestation?: "none" | "indirect" | "direct" | "enterprise";
  extensions?: Record<string, unknown>;
}

/** `react-native-passkey` get request (structural mirror of its types). */
export interface PasskeyGetRequest {
  challenge: string;
  rpId: string;
  timeout?: number;
  allowCredentials?: Array<{ type: "public-key"; id: string; transports?: string[] }>;
  userVerification?: "discouraged" | "preferred" | "required";
  extensions?: Record<string, unknown>;
}

export interface PasskeyCreateResultShape {
  id: string;
  rawId?: string;
  type?: string;
  authenticatorAttachment?: string;
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports?: string[];
    [key: string]: unknown;
  };
  clientExtensionResults?: unknown;
}

export interface PasskeyGetResultShape {
  id: string;
  rawId?: string;
  type?: string;
  authenticatorAttachment?: string;
  response: {
    authenticatorData: string;
    clientDataJSON: string;
    signature: string;
    userHandle?: string | null;
    [key: string]: unknown;
  };
  clientExtensionResults?: unknown;
}

export interface NativePasskeyApi {
  create(request: PasskeyCreateRequest): Promise<PasskeyCreateResultShape>;
  get(request: PasskeyGetRequest): Promise<PasskeyGetResultShape>;
  isSupported?: () => boolean;
}

export interface BrowserCredentialShape {
  id: string;
  rawId: ArrayBuffer;
  type: string;
  authenticatorAttachment?: string | null;
  response: {
    clientDataJSON: ArrayBuffer;
    attestationObject?: ArrayBuffer;
    authenticatorData?: ArrayBuffer;
    signature?: ArrayBuffer;
    userHandle?: ArrayBuffer | null;
    getTransports?: () => string[];
  };
  toJSON?: () => unknown;
}

export interface BrowserCredentialsApi {
  create(options: { publicKey: Record<string, unknown> }): Promise<BrowserCredentialShape | null>;
  get(options: { publicKey: Record<string, unknown> }): Promise<BrowserCredentialShape | null>;
}

export interface PasskeyCeremonyDeps {
  fetch: PasskeyCeremonyFetch;
  platformOs: string;
  loadNativePasskey?: () => Promise<NativePasskeyApi>;
  browserCredentials?: BrowserCredentialsApi | null;
}

const REGISTRATION_CANCELLED_MESSAGE = "Registration cancelled";
const AUTH_CANCELLED_MESSAGE = "Auth cancelled";
const PREVIOUSLY_REGISTERED_MESSAGE = "Previously registered";

/** Server registration options -> `Passkey.create` request. Pure pass-through. */
export function toPasskeyCreateRequest(options: PasskeyRegistrationOptions): PasskeyCreateRequest {
  return {
    challenge: options.challenge,
    rp: { id: options.rp.id, name: options.rp.name },
    user: {
      id: options.user.id,
      name: options.user.name,
      displayName: options.user.displayName,
    },
    pubKeyCredParams: options.pubKeyCredParams.map((param) => ({
      type: param.type,
      alg: param.alg,
    })),
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.excludeCredentials
      ? {
          excludeCredentials: options.excludeCredentials.map((credential) => ({
            type: credential.type,
            id: credential.id,
            ...(credential.transports ? { transports: [...credential.transports] } : {}),
          })),
        }
      : {}),
    ...(options.authenticatorSelection
      ? { authenticatorSelection: { ...options.authenticatorSelection } }
      : {}),
    ...(options.attestation
      ? { attestation: options.attestation as PasskeyCreateRequest["attestation"] }
      : {}),
    ...(options.extensions ? { extensions: options.extensions } : {}),
  };
}

/**
 * Server authentication options -> `Passkey.get` request. The server emits
 * `rpId`; a missing rpId is a server-shape error, surfaced by throwing so the
 * ceremony maps it through the normal error path instead of guessing an rp.
 */
export function toPasskeyGetRequest(options: PasskeyAuthenticationOptions): PasskeyGetRequest {
  if (!options.rpId) {
    throw new Error("Passkey authentication options did not include an rpId");
  }
  return {
    challenge: options.challenge,
    rpId: options.rpId,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.allowCredentials
      ? {
          allowCredentials: options.allowCredentials.map((credential) => ({
            type: credential.type,
            id: credential.id,
            ...(credential.transports ? { transports: [...credential.transports] } : {}),
          })),
        }
      : {}),
    ...(options.userVerification ? { userVerification: options.userVerification } : {}),
    ...(options.extensions ? { extensions: options.extensions } : {}),
  };
}

/**
 * Ceremony result -> `/passkey/verify-registration` body. Mirrors the pinned
 * web client: `clientExtensionResults` is stripped and only the JSON
 * credential shape is sent; `transports` is preserved because the server
 * persists it. Extra native fields (e.g. Android `publicKey`) are dropped.
 */
export function toVerifyRegistrationBody(
  result: PasskeyCreateResultShape,
  name?: string,
): { response: Record<string, unknown>; name?: string } {
  const response: Record<string, unknown> = {
    id: result.id,
    ...(result.rawId ? { rawId: result.rawId } : {}),
    type: result.type ?? "public-key",
    response: {
      clientDataJSON: result.response.clientDataJSON,
      attestationObject: result.response.attestationObject,
      ...(result.response.transports ? { transports: [...result.response.transports] } : {}),
    },
    ...(result.authenticatorAttachment
      ? { authenticatorAttachment: result.authenticatorAttachment }
      : {}),
  };
  return { response, ...(name ? { name } : {}) };
}

/** Ceremony result -> `/passkey/verify-authentication` body (same stripping). */
export function toVerifyAuthenticationBody(result: PasskeyGetResultShape): {
  response: Record<string, unknown>;
} {
  return {
    response: {
      id: result.id,
      ...(result.rawId ? { rawId: result.rawId } : {}),
      type: result.type ?? "public-key",
      response: {
        authenticatorData: result.response.authenticatorData,
        clientDataJSON: result.response.clientDataJSON,
        signature: result.response.signature,
        ...(result.response.userHandle ? { userHandle: result.response.userHandle } : {}),
      },
      ...(result.authenticatorAttachment
        ? { authenticatorAttachment: result.authenticatorAttachment }
        : {}),
    },
  };
}

function ceremonyErrorName(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as { error?: unknown; code?: unknown; name?: unknown; message?: unknown };
    for (const value of [record.error, record.code]) {
      if (typeof value === "string" && value.length > 0) return value;
    }
    if (typeof record.message === "string" && record.message.length > 0) return record.message;
    if (typeof record.name === "string" && record.name.length > 0) return record.name;
  }
  return error instanceof Error ? error.message : String(error ?? "");
}

function ceremonyErrorMessage(error: unknown, name: string): string | undefined {
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0 && message !== name) return message;
  }
  return undefined;
}

/**
 * Maps a ceremony/native/browser failure onto the existing passkey error
 * surface (`{code, message, status}`). Cancellation and already-registered
 * mirror the pinned web client's codes/messages; unknown registration
 * failures are 500s there too, while unknown authentication failures read as
 * a cancelled auth. Native setup problems (no native module in Expo Go,
 * device/OS without passkeys, bad associated-domain/asset-link config) keep
 * their native message under `PASSKEY_UNSUPPORTED` so the failure stays
 * diagnosable instead of reading as a user cancellation.
 */
export function mapPasskeyCeremonyError(
  error: unknown,
  kind: "register" | "authenticate",
): PasskeyCeremonyError {
  const name = ceremonyErrorName(error);
  const detail = ceremonyErrorMessage(error, name);
  const haystack = name.toLowerCase();

  if (
    haystack.includes("cancel") ||
    haystack.includes("abort") ||
    haystack.includes("notallowed") ||
    haystack.includes("not allowed") ||
    name === "UserCancelled" ||
    name === "Aborted"
  ) {
    return kind === "register"
      ? {
          code: "REGISTRATION_CANCELLED",
          message: REGISTRATION_CANCELLED_MESSAGE,
          status: 400,
          statusText: "BAD_REQUEST",
        }
      : {
          code: "AUTH_CANCELLED",
          message: AUTH_CANCELLED_MESSAGE,
          status: 400,
          statusText: "BAD_REQUEST",
        };
  }
  if (
    haystack.includes("alreadyexists") ||
    haystack.includes("previously_registered") ||
    haystack.includes("previously-registered")
  ) {
    return {
      code: "PREVIOUSLY_REGISTERED",
      message: PREVIOUSLY_REGISTERED_MESSAGE,
      status: 400,
      statusText: "BAD_REQUEST",
    };
  }
  if (
    haystack.includes("notsupported") ||
    haystack.includes("not supported") ||
    haystack.includes("nocreateoption") ||
    haystack.includes("badconfiguration") ||
    haystack.includes("notconfigured") ||
    haystack.includes("cannot find module") ||
    haystack.includes("native module") ||
    haystack.includes("turbomodule") ||
    haystack.includes("rp id cannot") ||
    haystack.includes("rp_id") ||
    haystack.includes("rpId")
  ) {
    return {
      code: "PASSKEY_UNSUPPORTED",
      message: detail ?? name,
      status: 400,
      statusText: "BAD_REQUEST",
    };
  }
  if (
    haystack.includes("nocredentials") ||
    haystack.includes("no credentials") ||
    haystack.includes("no viable credential")
  ) {
    return {
      code: "NO_CREDENTIALS",
      message: detail ?? "No viable credential is available for the user.",
      status: 400,
      statusText: "BAD_REQUEST",
    };
  }
  if (kind === "register") {
    return {
      code: "UNKNOWN_ERROR",
      message: detail ?? (name || "Unknown error"),
      status: 500,
      statusText: "INTERNAL_SERVER_ERROR",
    };
  }
  return {
    code: "AUTH_CANCELLED",
    message: detail ?? AUTH_CANCELLED_MESSAGE,
    status: 400,
    statusText: "BAD_REQUEST",
  };
}

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url (unpadded, as WebAuthn JSON uses) -> bytes. Pure JS, no Buffer. */
export function base64UrlToBytes(value: string): Uint8Array {
  const stripped = value.replace(/=+$/, "");
  const bytes: number[] = [];
  for (let index = 0; index < stripped.length; index += 4) {
    const chunk = stripped.slice(index, index + 4);
    const values = [...chunk].map((char) => BASE64URL_ALPHABET.indexOf(char));
    if (values.some((entry) => entry < 0)) throw new Error("Invalid base64url value");
    const [a = 0, b = 0, c = 0, d = 0] = values;
    bytes.push((a << 2) | (b >> 4));
    if (chunk.length > 2) bytes.push(((b & 0x0f) << 4) | (c >> 2));
    if (chunk.length > 3) bytes.push(((c & 0x03) << 6) | d);
  }
  return new Uint8Array(bytes);
}

/** Bytes -> unpadded base64url. Pure JS, no Buffer. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let result = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    result += BASE64URL_ALPHABET[a >> 2] ?? "";
    result += BASE64URL_ALPHABET[((a & 0x03) << 4) | ((b ?? 0) >> 4)] ?? "";
    if (b !== undefined) result += BASE64URL_ALPHABET[((b & 0x0f) << 2) | ((c ?? 0) >> 6)] ?? "";
    if (c !== undefined) result += BASE64URL_ALPHABET[c & 0x3f] ?? "";
  }
  return result;
}

function bufferToBase64Url(buffer: ArrayBuffer): string {
  return bytesToBase64Url(new Uint8Array(buffer));
}

/** Server registration options -> browser `PublicKeyCredentialCreationOptions`. */
export function browserCreateOptions(options: PasskeyRegistrationOptions): Record<string, unknown> {
  return {
    challenge: base64UrlToBytes(options.challenge),
    rp: { id: options.rp.id, name: options.rp.name },
    user: {
      id: base64UrlToBytes(options.user.id),
      name: options.user.name,
      displayName: options.user.displayName,
    },
    pubKeyCredParams: options.pubKeyCredParams,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.excludeCredentials
      ? {
          excludeCredentials: options.excludeCredentials.map((credential) => ({
            type: credential.type,
            id: base64UrlToBytes(credential.id),
            ...(credential.transports ? { transports: [...credential.transports] } : {}),
          })),
        }
      : {}),
    ...(options.authenticatorSelection
      ? { authenticatorSelection: { ...options.authenticatorSelection } }
      : {}),
    attestation: options.attestation ?? "none",
    ...(options.extensions ? { extensions: options.extensions } : {}),
  };
}

/** Server authentication options -> browser `PublicKeyCredentialRequestOptions`. */
export function browserGetOptions(options: PasskeyAuthenticationOptions): Record<string, unknown> {
  if (!options.rpId) {
    throw new Error("Passkey authentication options did not include an rpId");
  }
  return {
    challenge: base64UrlToBytes(options.challenge),
    rpId: options.rpId,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.allowCredentials
      ? {
          allowCredentials: options.allowCredentials.map((credential) => ({
            type: credential.type,
            id: base64UrlToBytes(credential.id),
            ...(credential.transports ? { transports: [...credential.transports] } : {}),
          })),
        }
      : {}),
    userVerification: options.userVerification ?? "preferred",
    ...(options.extensions ? { extensions: options.extensions } : {}),
  };
}

/** Browser credential -> the JSON shape the verify mappers above consume. */
export function browserCreateResult(credential: BrowserCredentialShape): PasskeyCreateResultShape {
  if (!credential.response.attestationObject) {
    throw new Error("Browser passkey creation returned no attestationObject");
  }
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    ...(credential.authenticatorAttachment
      ? { authenticatorAttachment: credential.authenticatorAttachment }
      : {}),
    response: {
      clientDataJSON: bufferToBase64Url(credential.response.clientDataJSON),
      attestationObject: bufferToBase64Url(credential.response.attestationObject),
      ...(credential.response.getTransports
        ? { transports: credential.response.getTransports() }
        : {}),
    },
  };
}

/** Browser credential -> the JSON shape the verify mappers above consume. */
export function browserGetResult(credential: BrowserCredentialShape): PasskeyGetResultShape {
  if (!credential.response.authenticatorData || !credential.response.signature) {
    throw new Error("Browser passkey authentication returned no assertion");
  }
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    ...(credential.authenticatorAttachment
      ? { authenticatorAttachment: credential.authenticatorAttachment }
      : {}),
    response: {
      authenticatorData: bufferToBase64Url(credential.response.authenticatorData),
      clientDataJSON: bufferToBase64Url(credential.response.clientDataJSON),
      signature: bufferToBase64Url(credential.response.signature),
      ...(credential.response.userHandle
        ? { userHandle: bufferToBase64Url(credential.response.userHandle) }
        : {}),
    },
  };
}

function defaultBrowserCredentials(): BrowserCredentialsApi | null {
  const credentials = (
    globalThis as unknown as { navigator?: { credentials?: BrowserCredentialsApi } }
  ).navigator?.credentials;
  return credentials ?? null;
}

async function defaultLoadNativePasskey(): Promise<NativePasskeyApi> {
  const loaded = (await import("react-native-passkey")) as {
    Passkey: NativePasskeyApi;
  };
  return loaded.Passkey;
}

function failure(error: unknown, kind: "register" | "authenticate"): PasskeyCeremonyResult {
  return { data: null, error: mapPasskeyCeremonyError(error, kind) };
}

export async function registerPasskeyCeremony(
  deps: PasskeyCeremonyDeps,
  input: { name?: string } = {},
): Promise<PasskeyCeremonyResult> {
  const options = await deps.fetch("/passkey/generate-register-options", {
    method: "GET",
    ...(input.name ? { query: { name: input.name } } : {}),
  });
  if (options.error || !options.data) {
    return {
      data: null,
      error:
        options.error ??
        mapPasskeyCeremonyError(
          new Error("Passkey registration options were unavailable"),
          "register",
        ),
    };
  }
  const registrationOptions = options.data as PasskeyRegistrationOptions;
  try {
    let created: PasskeyCreateResultShape;
    if (deps.platformOs === "web") {
      const credentials = deps.browserCredentials ?? defaultBrowserCredentials();
      if (!credentials) {
        return failure(new Error("Browser WebAuthn credentials are unavailable"), "register");
      }
      const credential = await credentials.create({
        publicKey: browserCreateOptions(registrationOptions),
      });
      if (!credential) return failure({ error: "UserCancelled" }, "register");
      created = browserCreateResult(credential);
    } else {
      const native = deps.loadNativePasskey
        ? await deps.loadNativePasskey()
        : await defaultLoadNativePasskey();
      if (native.isSupported && !native.isSupported()) {
        return failure(
          { error: "NotSupported", message: "Passkeys are not supported on this device." },
          "register",
        );
      }
      created = await native.create(toPasskeyCreateRequest(registrationOptions));
    }
    return deps.fetch("/passkey/verify-registration", {
      method: "POST",
      body: toVerifyRegistrationBody(created, input.name) as Record<string, unknown>,
    });
  } catch (error) {
    return failure(error, "register");
  }
}

export async function authenticatePasskeyCeremony(
  deps: PasskeyCeremonyDeps,
): Promise<PasskeyCeremonyResult> {
  const options = await deps.fetch("/passkey/generate-authenticate-options", {
    method: "GET",
  });
  if (options.error || !options.data) {
    return {
      data: null,
      error:
        options.error ??
        mapPasskeyCeremonyError(
          new Error("Passkey authentication options were unavailable"),
          "authenticate",
        ),
    };
  }
  const authenticationOptions = options.data as PasskeyAuthenticationOptions;
  try {
    let asserted: PasskeyGetResultShape;
    if (deps.platformOs === "web") {
      const credentials = deps.browserCredentials ?? defaultBrowserCredentials();
      if (!credentials) {
        return failure(new Error("Browser WebAuthn credentials are unavailable"), "authenticate");
      }
      const credential = await credentials.get({
        publicKey: browserGetOptions(authenticationOptions),
      });
      if (!credential) return failure({ error: "UserCancelled" }, "authenticate");
      asserted = browserGetResult(credential);
    } else {
      const native = deps.loadNativePasskey
        ? await deps.loadNativePasskey()
        : await defaultLoadNativePasskey();
      if (native.isSupported && !native.isSupported()) {
        return failure(
          { error: "NotSupported", message: "Passkeys are not supported on this device." },
          "authenticate",
        );
      }
      asserted = await native.get(toPasskeyGetRequest(authenticationOptions));
    }
    return deps.fetch("/passkey/verify-authentication", {
      method: "POST",
      body: toVerifyAuthenticationBody(asserted) as Record<string, unknown>,
    });
  } catch (error) {
    return failure(error, "authenticate");
  }
}
