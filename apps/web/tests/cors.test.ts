import { describe, expect, test } from "bun:test";

import { allowedCorsOrigin, corsHeaders } from "../src/lib/cors";

const LOCAL = { appOrigin: "http://localhost:3000", production: false };
const PRODUCTION = { appOrigin: "https://app.pharmeazor.example", production: true };

describe("allowedCorsOrigin", () => {
  test("admits the configured application origin in production", () => {
    expect(allowedCorsOrigin("https://app.pharmeazor.example", PRODUCTION)).toBe(
      "https://app.pharmeazor.example",
    );
  });

  test("admits loopback development origins outside production", () => {
    expect(allowedCorsOrigin("http://localhost:19000", LOCAL)).toBe("http://localhost:19000");
    expect(allowedCorsOrigin("http://127.0.0.1:8081", LOCAL)).toBe("http://127.0.0.1:8081");
  });

  test("never admits a loopback origin in production", () => {
    expect(allowedCorsOrigin("http://localhost:19000", PRODUCTION)).toBeNull();
  });

  test("rejects an unrelated origin", () => {
    expect(allowedCorsOrigin("https://evil.example", LOCAL)).toBeNull();
    expect(allowedCorsOrigin("http://localhost.evil.example:19000", LOCAL)).toBeNull();
  });

  test("rejects a missing origin and a malformed one", () => {
    expect(allowedCorsOrigin(null, LOCAL)).toBeNull();
    expect(allowedCorsOrigin("not a url", LOCAL)).toBeNull();
  });

  test("normalizes a trailing slash", () => {
    expect(allowedCorsOrigin("http://localhost:3000/", LOCAL)).toBe("http://localhost:3000");
  });
});

describe("corsHeaders", () => {
  test("echoes the origin, allows credentials and the requested headers", () => {
    const headers = corsHeaders(
      "http://localhost:19000",
      new Headers({ "access-control-request-headers": "content-type, x-captcha-response" }),
    );
    expect(headers["Access-Control-Allow-Origin"]).toBe("http://localhost:19000");
    expect(headers["Access-Control-Allow-Credentials"]).toBe("true");
    expect(headers["Access-Control-Allow-Headers"]).toBe("content-type, x-captcha-response");
    expect(headers.Vary).toBe("Origin");
  });

  test("falls back to a default header list", () => {
    expect(corsHeaders("http://localhost:19000")["Access-Control-Allow-Headers"]).toContain(
      "Content-Type",
    );
  });
});
