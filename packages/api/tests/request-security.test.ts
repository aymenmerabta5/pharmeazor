import { afterEach, describe, expect, test } from "bun:test";

import { rejectUnsafeOrpcRequest } from "../src/request-security";

const COOKIE = "better-auth.session_token=abc";

function mutation(headers: Record<string, string>): Request {
  return new Request("http://localhost:3000/api/rpc/me", {
    method: "POST",
    headers: { cookie: COOKIE, "content-type": "application/json", ...headers },
  });
}

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
});

describe("rejectUnsafeOrpcRequest", () => {
  test("allows a same-origin cookie mutation", () => {
    expect(
      rejectUnsafeOrpcRequest(
        mutation({ origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }),
      ),
    ).toBeNull();
  });

  test("allows the Expo web development origin outside production", () => {
    expect(
      rejectUnsafeOrpcRequest(
        mutation({ origin: "http://localhost:19000", "sec-fetch-site": "same-site" }),
      ),
    ).toBeNull();
  });

  test("rejects that same request in production", () => {
    process.env.NODE_ENV = "production";
    const response = rejectUnsafeOrpcRequest(
      mutation({ origin: "http://localhost:19000", "sec-fetch-site": "same-site" }),
    );
    expect(response?.status).toBe(403);
  });

  test("rejects a foreign origin even in development", () => {
    const response = rejectUnsafeOrpcRequest(
      mutation({ origin: "https://evil.example", "sec-fetch-site": "same-site" }),
    );
    expect(response?.status).toBe(403);
  });

  test("rejects a cookie mutation with no browser metadata and no native marker", () => {
    const response = rejectUnsafeOrpcRequest(mutation({}));
    expect(response?.status).toBe(403);
  });

  test("allows the native CSRF marker when no origin is exposed", () => {
    expect(rejectUnsafeOrpcRequest(mutation({ "x-ghostinit-native-client": "expo" }))).toBeNull();
  });

  test("never blocks a safe read", () => {
    const request = new Request("http://localhost:3000/api/rpc/me", {
      method: "GET",
      headers: { cookie: COOKIE, origin: "https://evil.example" },
    });
    expect(rejectUnsafeOrpcRequest(request)).toBeNull();
  });
});
