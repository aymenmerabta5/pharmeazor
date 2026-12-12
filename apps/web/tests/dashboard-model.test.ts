import { describe, expect, test } from "bun:test";

import {
  dashboardRole,
  dashboardRoleLabelKey,
  overviewFailureState,
} from "../src/features/dashboard/model";

describe("dashboard role vocabulary", () => {
  test("maps every shared administrator role to the same badge", () => {
    expect(dashboardRoleLabelKey("admin")).toBe("identity.roleAdmin");
    expect(dashboardRoleLabelKey("superAdmin")).toBe("identity.roleAdmin");
    expect(dashboardRoleLabelKey("user")).toBe("identity.roleUser");
  });

  test("normalizes a missing role and keeps an unknown one visible", () => {
    expect(dashboardRole(undefined)).toBe("user");
    expect(dashboardRoleLabelKey(undefined)).toBe("identity.roleUser");
    expect(dashboardRoleLabelKey("auditor")).toBeNull();
    expect(dashboardRoleLabelKey("")).toBe("identity.roleUser");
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
