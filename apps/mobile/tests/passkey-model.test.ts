import { describe, expect, it } from "bun:test";
import { passkeyDeviceLabelKey, passkeyDisplayName } from "../src/features/settings/model";

describe("passkey device label", () => {
  it("prefers the backed-up state over the device type", () => {
    expect(passkeyDeviceLabelKey({ backedUp: true, deviceType: "singleDevice" })).toBe("backedUp");
    expect(passkeyDeviceLabelKey({ backedUp: true, deviceType: "multiDevice" })).toBe("backedUp");
  });

  it("maps single-device credentials to device-bound", () => {
    expect(passkeyDeviceLabelKey({ backedUp: false, deviceType: "singleDevice" })).toBe(
      "deviceBound",
    );
  });

  it("maps multi-device credentials to backup-eligible", () => {
    expect(passkeyDeviceLabelKey({ backedUp: false, deviceType: "multiDevice" })).toBe(
      "backupEligible",
    );
  });

  it("falls back to unknown for unrecognised device types", () => {
    expect(passkeyDeviceLabelKey({ backedUp: false, deviceType: "unknown" })).toBe("unknownDevice");
  });
});

describe("passkey display name", () => {
  it("shows the server name when one is set", () => {
    expect(passkeyDisplayName({ name: "Work laptop" }, "Unnamed passkey")).toBe("Work laptop");
  });

  it("falls back to the unnamed label when no name is set", () => {
    expect(passkeyDisplayName({ name: undefined }, "Unnamed passkey")).toBe("Unnamed passkey");
    expect(passkeyDisplayName({ name: "" }, "Unnamed passkey")).toBe("Unnamed passkey");
    expect(passkeyDisplayName({ name: "   " }, "Unnamed passkey")).toBe("Unnamed passkey");
  });
});
