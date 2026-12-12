import { describe, expect, it } from "bun:test";
import { safeRedirectPath } from "../src/features/auth/redirect-path";
import { isEmailNotVerifiedError, sessionEmailVerified } from "../src/lib/auth-model";

describe("safeRedirectPath", () => {
  it("keeps same-origin relative paths, query included", () => {
    expect(safeRedirectPath("/share/abc123")).toBe("/share/abc123");
    expect(safeRedirectPath("/agent?c=session-1")).toBe("/agent?c=session-1");
    expect(safeRedirectPath("/checkout?checkout=success")).toBe("/checkout?checkout=success");
  });

  it("rejects absolute, protocol-relative, and malformed values", () => {
    expect(safeRedirectPath(null)).toBeNull();
    expect(safeRedirectPath(undefined)).toBeNull();
    expect(safeRedirectPath("")).toBeNull();
    expect(safeRedirectPath("https://evil.example/phish")).toBeNull();
    expect(safeRedirectPath("//evil.example/phish")).toBeNull();
    expect(safeRedirectPath("/\\evil.example")).toBeNull();
    expect(safeRedirectPath("relative/path")).toBeNull();
    expect(safeRedirectPath("/a\nb")).toBeNull();
  });
});

describe("email verification helpers", () => {
  it("recognises the EMAIL_NOT_VERIFIED error code", () => {
    expect(isEmailNotVerifiedError({ code: "EMAIL_NOT_VERIFIED" })).toBe(true);
    expect(isEmailNotVerifiedError({ code: "INVALID_CREDENTIALS" })).toBe(false);
    expect(isEmailNotVerifiedError(null)).toBe(false);
  });

  it("counts only an explicit true as verified", () => {
    expect(sessionEmailVerified({ emailVerified: true })).toBe(true);
    expect(sessionEmailVerified({ emailVerified: false })).toBe(false);
    expect(sessionEmailVerified({})).toBe(false);
    expect(sessionEmailVerified(null)).toBe(false);
  });
});
