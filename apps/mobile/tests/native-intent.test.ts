import { describe, expect, it } from "bun:test";

process.env.EXPO_PUBLIC_APP_URL = "https://app.pharmeazor.example";
const { redirectSystemPath } = await import("../app/+native-intent");

describe("redirectSystemPath legacy deep links", () => {
  it("collapses provider-return paths onto the checkout outcome", () => {
    expect(redirectSystemPath({ path: "pharmeazor://checkout/success", initial: true })).toBe(
      "/checkout?checkout=success",
    );
    expect(redirectSystemPath({ path: "pharmeazor://checkout/cancel", initial: true })).toBe(
      "/checkout?checkout=cancel",
    );
    expect(
      redirectSystemPath({ path: "https://app.pharmeazor.example/billing/success", initial: true }),
    ).toBe("/checkout?checkout=success");
    expect(redirectSystemPath({ path: "/checkout/success", initial: false })).toBe(
      "/checkout?checkout=success",
    );
  });

  it("preserves the incoming query string when collapsing", () => {
    expect(
      redirectSystemPath({ path: "pharmeazor://checkout/cancel?rail=stripe", initial: true }),
    ).toBe("/checkout?checkout=cancel&rail=stripe");
  });

  it("collapses the web admin user paths onto the mobile admin screen", () => {
    expect(redirectSystemPath({ path: "pharmeazor://admin/users", initial: true })).toBe("/admin");
    expect(redirectSystemPath({ path: "pharmeazor://admin/users/create", initial: true })).toBe(
      "/admin",
    );
  });

  it("leaves trusted paths with a mobile route untouched", () => {
    expect(
      redirectSystemPath({ path: "pharmeazor://auth/reset-password?token=abc", initial: true }),
    ).toBe("pharmeazor://auth/reset-password?token=abc");
    expect(redirectSystemPath({ path: "/assistant?c=session-1", initial: false })).toBe(
      "/assistant?c=session-1",
    );
  });

  it("still rejects untrusted hosts and empty paths", () => {
    expect(
      redirectSystemPath({ path: "https://evil.example/checkout/success", initial: true }),
    ).toBe("/");
    expect(redirectSystemPath({ path: null, initial: true })).toBe("/");
  });
});
