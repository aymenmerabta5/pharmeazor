import { describe, expect, test } from "bun:test";
import { trustedApiUrl, withDevelopmentHost } from "../src/adapters/api-origin";

describe("withDevelopmentHost", () => {
  test("replaces a loopback host with the Expo development host", () => {
    expect(withDevelopmentHost("http://localhost:3000", "192.168.1.20:8081")).toBe(
      "http://192.168.1.20:3000",
    );
    expect(withDevelopmentHost("http://127.0.0.1:3000", "192.168.1.20:8081")).toBe(
      "http://192.168.1.20:3000",
    );
  });

  test("keeps a non-loopback origin untouched", () => {
    expect(withDevelopmentHost("https://api.pharmeazor.example", "192.168.1.20:8081")).toBe(
      "https://api.pharmeazor.example",
    );
  });

  test("keeps the configured origin when Expo reports no host", () => {
    expect(withDevelopmentHost("http://localhost:3000", null)).toBe("http://localhost:3000");
    expect(withDevelopmentHost("http://localhost:3000", undefined)).toBe("http://localhost:3000");
  });

  test("ignores a malformed host URI", () => {
    expect(withDevelopmentHost("http://localhost:3000", "not a host: :::")).toBe(
      "http://localhost:3000",
    );
  });

  test("the shipped trust policy still rejects plain HTTP to a non-loopback host", () => {
    // The development-host rewrite above is a dev-only convenience; a shipped
    // build must never send credentials to a plain-HTTP LAN origin.
    expect(trustedApiUrl("http://192.168.1.20:3000")).toBeNull();
  });
});
