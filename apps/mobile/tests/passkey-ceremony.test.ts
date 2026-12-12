import { describe, expect, it } from "bun:test";
import {
  authenticatePasskeyCeremony,
  base64UrlToBytes,
  browserCreateOptions,
  browserCreateResult,
  browserGetOptions,
  browserGetResult,
  bytesToBase64Url,
  mapPasskeyCeremonyError,
  registerPasskeyCeremony,
  toPasskeyCreateRequest,
  toPasskeyGetRequest,
  toVerifyAuthenticationBody,
  toVerifyRegistrationBody,
  type NativePasskeyApi,
  type PasskeyCeremonyFetch,
  type PasskeyRegistrationOptions,
} from "../src/adapters/passkey-ceremony";

const registrationOptions: PasskeyRegistrationOptions = {
  challenge: "Y2hhbGxlbmdl",
  rp: { id: "api.pharmeazor.example", name: "pharmeazor" },
  user: { id: "dXNlcjE", name: "user@example.com", displayName: "user@example.com" },
  pubKeyCredParams: [
    { type: "public-key", alg: -7 },
    { type: "public-key", alg: -257 },
  ],
  timeout: 60000,
  excludeCredentials: [{ type: "public-key", id: "ZXhpc3Rpbmc", transports: ["internal"] }],
  authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  attestation: "none",
};

describe("options-to-ceremony mapping", () => {
  it("maps registration options onto the native create request", () => {
    expect(toPasskeyCreateRequest(registrationOptions)).toEqual({
      challenge: "Y2hhbGxlbmdl",
      rp: { id: "api.pharmeazor.example", name: "pharmeazor" },
      user: { id: "dXNlcjE", name: "user@example.com", displayName: "user@example.com" },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      timeout: 60000,
      excludeCredentials: [{ type: "public-key", id: "ZXhpc3Rpbmc", transports: ["internal"] }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      attestation: "none",
    });
  });

  it("maps authentication options onto the native get request", () => {
    expect(
      toPasskeyGetRequest({
        challenge: "Y2hhbGxlbmdl",
        rpId: "api.pharmeazor.example",
        allowCredentials: [{ type: "public-key", id: "Y3JlZA" }],
        userVerification: "preferred",
      }),
    ).toEqual({
      challenge: "Y2hhbGxlbmdl",
      rpId: "api.pharmeazor.example",
      allowCredentials: [{ type: "public-key", id: "Y3JlZA" }],
      userVerification: "preferred",
    });
  });

  it("refuses authentication options without an rpId instead of guessing one", () => {
    expect(() => toPasskeyGetRequest({ challenge: "Y2hhbGxlbmdl" })).toThrow("rpId");
  });
});

describe("ceremony-to-verify-body mapping", () => {
  it("strips extension results and native extras from the registration response", () => {
    const body = toVerifyRegistrationBody(
      {
        id: "Y3JlZA",
        rawId: "Y3JlZA",
        type: "public-key",
        authenticatorAttachment: "platform",
        response: {
          clientDataJSON: "Y2xpZW50",
          attestationObject: "YXR0ZXN0",
          transports: ["internal"],
          publicKey: "should-be-dropped",
          authenticatorData: "also-dropped",
        } as never,
        clientExtensionResults: { largeBlob: { supported: true } },
      },
      "Phone",
    );
    expect(body).toEqual({
      response: {
        id: "Y3JlZA",
        rawId: "Y3JlZA",
        type: "public-key",
        response: {
          clientDataJSON: "Y2xpZW50",
          attestationObject: "YXR0ZXN0",
          transports: ["internal"],
        },
        authenticatorAttachment: "platform",
      },
      name: "Phone",
    });
  });

  it("omits the name when none was given", () => {
    const body = toVerifyRegistrationBody({
      id: "Y3JlZA",
      response: { clientDataJSON: "Y2xpZW50", attestationObject: "YXR0ZXN0" },
    });
    expect(body).toEqual({
      response: {
        id: "Y3JlZA",
        type: "public-key",
        response: { clientDataJSON: "Y2xpZW50", attestationObject: "YXR0ZXN0" },
      },
    });
  });

  it("strips extension results from the authentication response", () => {
    expect(
      toVerifyAuthenticationBody({
        id: "Y3JlZA",
        rawId: "Y3JlZA",
        type: "public-key",
        response: {
          authenticatorData: "YXV0aA",
          clientDataJSON: "Y2xpZW50",
          signature: "c2ln",
          userHandle: "dXNlcjE",
          attestationObject: "dropped",
        } as never,
        clientExtensionResults: { prf: { enabled: true } },
      }),
    ).toEqual({
      response: {
        id: "Y3JlZA",
        rawId: "Y3JlZA",
        type: "public-key",
        response: {
          authenticatorData: "YXV0aA",
          clientDataJSON: "Y2xpZW50",
          signature: "c2ln",
          userHandle: "dXNlcjE",
        },
      },
    });
  });
});

describe("ceremony error mapping", () => {
  it("maps native cancellation onto the web client's cancelled codes", () => {
    expect(mapPasskeyCeremonyError({ error: "UserCancelled" }, "register")).toEqual({
      code: "REGISTRATION_CANCELLED",
      message: "Registration cancelled",
      status: 400,
      statusText: "BAD_REQUEST",
    });
    expect(mapPasskeyCeremonyError({ error: "UserCancelled" }, "authenticate")).toEqual({
      code: "AUTH_CANCELLED",
      message: "Auth cancelled",
      status: 400,
      statusText: "BAD_REQUEST",
    });
  });

  it("maps an existing device credential to PREVIOUSLY_REGISTERED", () => {
    expect(mapPasskeyCeremonyError({ error: "CredentialAlreadyExists" }, "register").code).toBe(
      "PREVIOUSLY_REGISTERED",
    );
  });

  it("keeps unsupported setup problems diagnosable instead of calling them cancellations", () => {
    expect(
      mapPasskeyCeremonyError(
        { error: "NotSupported", message: "Passkeys are not supported on this device." },
        "register",
      ),
    ).toEqual({
      code: "PASSKEY_UNSUPPORTED",
      message: "Passkeys are not supported on this device.",
      status: 400,
      statusText: "BAD_REQUEST",
    });
    expect(
      mapPasskeyCeremonyError(new Error("Cannot find module 'react-native-passkey'"), "register")
        .code,
    ).toBe("PASSKEY_UNSUPPORTED");
    expect(
      mapPasskeyCeremonyError(
        { error: "BadConfiguration", message: "RP ID cannot be validated." },
        "authenticate",
      ).code,
    ).toBe("PASSKEY_UNSUPPORTED");
  });

  it("distinguishes no-credentials from cancellation", () => {
    expect(mapPasskeyCeremonyError({ error: "NoCredentials" }, "authenticate")).toMatchObject({
      code: "NO_CREDENTIALS",
      status: 400,
    });
  });

  it("mirrors the web client's unknown-error split", () => {
    expect(mapPasskeyCeremonyError(new Error("boom"), "register")).toMatchObject({
      code: "UNKNOWN_ERROR",
      message: "boom",
      status: 500,
    });
    expect(mapPasskeyCeremonyError(new Error("boom"), "authenticate")).toMatchObject({
      code: "AUTH_CANCELLED",
      status: 400,
    });
  });
});

describe("base64url helpers", () => {
  it("round-trips every length modulo 4", () => {
    for (const bytes of [
      new Uint8Array([0x66]),
      new Uint8Array([0x66, 0x6f]),
      new Uint8Array([0x66, 0x6f, 0x6f]),
      new Uint8Array([0x66, 0x6f, 0x6f, 0x62]),
      new Uint8Array([0xfb, 0xff, 0xfe]),
      new Uint8Array([]),
    ]) {
      expect(base64UrlToBytes(bytesToBase64Url(bytes))).toEqual(bytes);
    }
  });

  it("decodes the unpadded WebAuthn form", () => {
    expect(bytesToBase64Url(base64UrlToBytes("aGVsbG8"))).toBe("aGVsbG8");
    expect(() => base64UrlToBytes("not*base64url")).toThrow("Invalid base64url");
  });
});

describe("browser options conversion", () => {
  it("decodes challenge, user id, and credential ids to bytes", () => {
    const options = browserCreateOptions(registrationOptions);
    expect(options.challenge).toEqual(base64UrlToBytes(registrationOptions.challenge));
    expect((options.user as { id: Uint8Array }).id).toEqual(
      base64UrlToBytes(registrationOptions.user.id),
    );
    expect((options.excludeCredentials as Array<{ id: Uint8Array }>)[0]?.id).toEqual(
      base64UrlToBytes("ZXhpc3Rpbmc"),
    );
  });

  it("requires an rpId for browser authentication options", () => {
    expect(() => browserGetOptions({ challenge: "Y2hhbGxlbmdl" })).toThrow("rpId");
  });

  it("serializes browser credentials back to base64url JSON", () => {
    const created = browserCreateResult({
      id: "Y3JlZA",
      rawId: base64UrlToBytes("Y3JlZA").buffer as ArrayBuffer,
      type: "public-key",
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: base64UrlToBytes("Y2xpZW50").buffer as ArrayBuffer,
        attestationObject: base64UrlToBytes("YXR0ZXN0").buffer as ArrayBuffer,
        getTransports: () => ["internal"],
      },
    });
    expect(created.response).toEqual({
      clientDataJSON: "Y2xpZW50",
      attestationObject: "YXR0ZXN0",
      transports: ["internal"],
    });

    const asserted = browserGetResult({
      id: "Y3JlZA",
      rawId: base64UrlToBytes("Y3JlZA").buffer as ArrayBuffer,
      type: "public-key",
      response: {
        clientDataJSON: base64UrlToBytes("Y2xpZW50").buffer as ArrayBuffer,
        authenticatorData: base64UrlToBytes("YXV0aA").buffer as ArrayBuffer,
        signature: base64UrlToBytes("c2ln").buffer as ArrayBuffer,
        userHandle: base64UrlToBytes("dXNlcjE").buffer as ArrayBuffer,
      },
    });
    expect(asserted.response.userHandle).toBe("dXNlcjE");
  });
});

function recordingFetch(responses: Record<string, unknown>) {
  const calls: Array<{ path: string; options?: unknown }> = [];
  const fetch: PasskeyCeremonyFetch = async (path, options) => {
    calls.push({ path, options });
    const data = responses[path];
    if (data === undefined) return { data: null, error: { message: "unexpected path" } };
    return { data, error: null };
  };
  return { calls, fetch };
}

const nativePasskey: NativePasskeyApi = {
  isSupported: () => true,
  create: async (request) => ({
    id: "Y3JlZA",
    rawId: "Y3JlZA",
    type: "public-key",
    response: {
      clientDataJSON: "Y2xpZW50",
      attestationObject: "YXR0ZXN0",
      transports: ["internal"],
    },
    clientExtensionResults: { dropped: true },
    ...(request.challenge ? {} : {}),
  }),
  get: async () => ({
    id: "Y3JlZA",
    rawId: "Y3JlZA",
    type: "public-key",
    response: { authenticatorData: "YXV0aA", clientDataJSON: "Y2xpZW50", signature: "c2ln" },
    clientExtensionResults: { dropped: true },
  }),
};

describe("registerPasskeyCeremony", () => {
  it("runs generate -> native create -> verify with the passkey name", async () => {
    const { calls, fetch } = recordingFetch({
      "/passkey/generate-register-options": registrationOptions,
      "/passkey/verify-registration": { id: "pk1" },
    });
    const result = await registerPasskeyCeremony(
      { fetch, platformOs: "ios", loadNativePasskey: async () => nativePasskey },
      { name: "Phone" },
    );
    expect(result).toEqual({ data: { id: "pk1" }, error: null });
    expect(calls.map((call) => call.path)).toEqual([
      "/passkey/generate-register-options",
      "/passkey/verify-registration",
    ]);
    expect(calls[0]?.options).toMatchObject({ method: "GET", query: { name: "Phone" } });
    const verifyOptions = calls[1]?.options as {
      body: { response: Record<string, unknown>; name?: string };
    };
    const verifyBody = verifyOptions.body;
    expect(verifyBody.name).toBe("Phone");
    expect(verifyBody.response).toMatchObject({
      id: "Y3JlZA",
      response: { clientDataJSON: "Y2xpZW50", attestationObject: "YXR0ZXN0" },
    });
    expect("clientExtensionResults" in verifyBody.response).toBe(false);
  });

  it("does not call verify when the native ceremony is cancelled", async () => {
    const { calls, fetch } = recordingFetch({
      "/passkey/generate-register-options": registrationOptions,
    });
    const result = await registerPasskeyCeremony({
      fetch,
      platformOs: "android",
      loadNativePasskey: async () => ({
        ...nativePasskey,
        create: async () => {
          throw { error: "UserCancelled", message: "The user cancelled the request." };
        },
      }),
    });
    expect(result.error).toMatchObject({ code: "REGISTRATION_CANCELLED", status: 400 });
    expect(calls.map((call) => call.path)).toEqual(["/passkey/generate-register-options"]);
  });

  it("surfaces a missing native module (Expo Go) as unsupported, never as success", async () => {
    const { fetch } = recordingFetch({
      "/passkey/generate-register-options": registrationOptions,
    });
    const result = await registerPasskeyCeremony({
      fetch,
      platformOs: "ios",
      loadNativePasskey: async () => {
        throw new Error("Cannot find module 'react-native-passkey'");
      },
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ code: "PASSKEY_UNSUPPORTED" });
  });

  it("runs the browser ceremony on the web target", async () => {
    const { calls, fetch } = recordingFetch({
      "/passkey/generate-register-options": registrationOptions,
      "/passkey/verify-registration": { id: "pk1" },
    });
    const result = await registerPasskeyCeremony({
      fetch,
      platformOs: "web",
      browserCredentials: {
        create: async ({ publicKey }) => {
          expect(publicKey.challenge as Uint8Array).toBeInstanceOf(Uint8Array);
          return {
            id: "Y3JlZA",
            rawId: base64UrlToBytes("Y3JlZA").buffer as ArrayBuffer,
            type: "public-key",
            response: {
              clientDataJSON: base64UrlToBytes("Y2xpZW50").buffer as ArrayBuffer,
              attestationObject: base64UrlToBytes("YXR0ZXN0").buffer as ArrayBuffer,
              getTransports: () => ["hybrid"],
            },
          };
        },
        get: async () => null,
      },
    });
    expect(result.error).toBeNull();
    const verifyOptions = calls[1]?.options as {
      body: { response: { response: Record<string, unknown> } };
    };
    expect(verifyOptions.body.response.response.transports).toEqual(["hybrid"]);
  });
});

describe("authenticatePasskeyCeremony", () => {
  it("runs generate -> native get -> verify", async () => {
    const { calls, fetch } = recordingFetch({
      "/passkey/generate-authenticate-options": {
        challenge: "Y2hhbGxlbmdl",
        rpId: "api.pharmeazor.example",
        userVerification: "preferred",
      },
      "/passkey/verify-authentication": { session: { id: "s1" }, user: { id: "u1" } },
    });
    const result = await authenticatePasskeyCeremony({
      fetch,
      platformOs: "android",
      loadNativePasskey: async () => nativePasskey,
    });
    expect(result.error).toBeNull();
    expect(calls.map((call) => call.path)).toEqual([
      "/passkey/generate-authenticate-options",
      "/passkey/verify-authentication",
    ]);
    const verifyOptions = calls[1]?.options as { body: { response: Record<string, unknown> } };
    const verifyBody = verifyOptions.body;
    expect(verifyBody.response).toMatchObject({
      id: "Y3JlZA",
      response: { signature: "c2ln" },
    });
    expect("clientExtensionResults" in verifyBody.response).toBe(false);
  });

  it("reports an unsupported device instead of verifying", async () => {
    const { calls, fetch } = recordingFetch({
      "/passkey/generate-authenticate-options": {
        challenge: "Y2hhbGxlbmdl",
        rpId: "api.pharmeazor.example",
      },
    });
    const result = await authenticatePasskeyCeremony({
      fetch,
      platformOs: "ios",
      loadNativePasskey: async () => ({ ...nativePasskey, isSupported: () => false }),
    });
    expect(result.error).toMatchObject({ code: "PASSKEY_UNSUPPORTED" });
    expect(calls).toHaveLength(1);
  });

  it("passes a generate-options failure straight through", async () => {
    const fetch: PasskeyCeremonyFetch = async () => ({
      data: null,
      error: {
        code: "SESSION_REQUIRED",
        message: "Passkey registration requires an authenticated session",
        status: 401,
        statusText: "UNAUTHORIZED",
      },
    });
    const result = await registerPasskeyCeremony(
      { fetch, platformOs: "ios", loadNativePasskey: async () => nativePasskey },
      {},
    );
    expect(result.error).toMatchObject({ code: "SESSION_REQUIRED", status: 401 });
  });
});
