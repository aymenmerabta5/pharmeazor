import { describe, expect, test } from "bun:test";

import { dashboardIdentityState, overviewFailureState } from "../src/features/dashboard/model";

describe("dashboard identity state", () => {
  test("separates a failed session request from a signed-out visitor", () => {
    expect(dashboardIdentityState({ user: undefined, isPending: false, error: null })).toBe(
      "unauthenticated",
    );
    expect(
      dashboardIdentityState({
        user: undefined,
        isPending: false,
        error: new Error("session request failed"),
      }),
    ).toBe("error");
    expect(dashboardIdentityState({ user: undefined, isPending: true, error: null })).toBe(
      "loading",
    );
    expect(dashboardIdentityState({ user: { id: "user-1" }, isPending: false, error: null })).toBe(
      "authenticated",
    );
  });
});

describe("overview failure state", () => {
  test("keeps a failed refresh non-blocking while cached data exists", () => {
    expect(overviewFailureState({ isError: false, hasOverview: false })).toBe("none");
    expect(overviewFailureState({ isError: false, hasOverview: true })).toBe("none");
    expect(overviewFailureState({ isError: true, hasOverview: false })).toBe("blocking");
    expect(overviewFailureState({ isError: true, hasOverview: true })).toBe("refresh");
  });
});
