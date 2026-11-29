import { describe, expect, it } from "bun:test";
import { canonicalEveFacadePath, installEveFacadeFetch } from "../src/lib/eve-facade-fetch";

describe("canonical Eve facade path", () => {
  it("drops the SDK's /eve/v1 suffix", () => {
    expect(canonicalEveFacadePath("/api/agent/harness/v1/eve/v1/session")).toBe(
      "/api/agent/harness/v1/session",
    );
    expect(canonicalEveFacadePath("/api/agent/harness/v1/eve/v1/session/wrun_1/stream")).toBe(
      "/api/agent/harness/v1/session/wrun_1/stream",
    );
  });

  it("leaves canonical and unrelated paths untouched", () => {
    expect(canonicalEveFacadePath("/api/agent/harness/v1/session")).toBeNull();
    expect(canonicalEveFacadePath("/api/agent/harness/v1/eve/v1x/session")).toBeNull();
    expect(canonicalEveFacadePath("/eve/v1/session")).toBeNull();
    expect(canonicalEveFacadePath("/api/agent/conversations")).toBeNull();
  });
});

describe("Eve facade fetch rewrite", () => {
  it("sends same-origin SDK requests to the canonical facade once", async () => {
    const requested: string[] = [];
    const scope = {
      fetch: async (input: RequestInfo | URL, _init?: RequestInit) => {
        requested.push(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        return new Response("ok");
      },
      location: { href: "http://localhost:3000/agent", origin: "http://localhost:3000" },
    };

    installEveFacadeFetch(scope);
    const installed = scope.fetch;
    installEveFacadeFetch(scope);
    expect(scope.fetch).toBe(installed);
    await scope.fetch("/api/agent/harness/v1/eve/v1/session?cursor=1", { method: "POST" });
    await scope.fetch("/api/agent/harness/v1/session");
    await scope.fetch("https://example.com/api/agent/harness/v1/eve/v1/session");

    expect(requested).toEqual([
      "http://localhost:3000/api/agent/harness/v1/session?cursor=1",
      "/api/agent/harness/v1/session",
      "https://example.com/api/agent/harness/v1/eve/v1/session",
    ]);
  });
});
