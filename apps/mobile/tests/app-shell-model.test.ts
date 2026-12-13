import { describe, expect, test } from "bun:test";

import { sessionRequestFailed } from "../src/features/app-shell/model";

describe("session request failure", () => {
  test("a missing session with a request error is a failure, not a sign-out", () => {
    expect(sessionRequestFailed({ hasSession: false, error: new Error("HTTP 500") })).toBe(true);
  });

  test("a missing session without an error is a genuine anonymous visitor", () => {
    expect(sessionRequestFailed({ hasSession: false, error: null })).toBe(false);
  });

  test("a cached session stays usable when a background refresh errors", () => {
    expect(sessionRequestFailed({ hasSession: true, error: new Error("offline") })).toBe(false);
    expect(sessionRequestFailed({ hasSession: true, error: null })).toBe(false);
  });
});
