import { describe, expect, it } from "bun:test";
import {
  MANUAL_RECEIPT_MAX_BYTES,
  filterManualReviewQueue,
  formatReceiptSize,
  manualAmountMinor,
  manualPaymentFingerprint,
  manualReceiptAllowed,
  type ManualReceiptAsset,
} from "../src/features/manual-payments/model";
import {
  createManualPaymentSchema,
  createManualReviewSchema,
} from "../src/features/manual-payments/schema";

function receipt(partial: Partial<ManualReceiptAsset> = {}): ManualReceiptAsset {
  return {
    name: "transfer.png",
    size: 1024,
    mimeType: "image/png",
    uri: "file:///transfer.png",
    lastModified: 1_700_000_000_000,
    ...partial,
  };
}

describe("manualAmountMinor", () => {
  it("reads whole and fractional DZD amounts into minor units", () => {
    expect(manualAmountMinor("100")).toBe(10_000);
    expect(manualAmountMinor("5000")).toBe(500_000);
    expect(manualAmountMinor("123.4")).toBe(12_340);
    expect(manualAmountMinor("123,45")).toBe(12_345);
    expect(manualAmountMinor(" 250.00 ")).toBe(25_000);
  });

  it("accepts the rail boundaries", () => {
    expect(manualAmountMinor("100")).toBe(10_000);
    expect(manualAmountMinor("1000000")).toBe(100_000_000);
  });

  it("rejects amounts outside the rail range or malformed text", () => {
    expect(manualAmountMinor("99.99")).toBeNull();
    expect(manualAmountMinor("0.01")).toBeNull();
    expect(manualAmountMinor("1000000.01")).toBeNull();
    expect(manualAmountMinor("")).toBeNull();
    expect(manualAmountMinor("abc")).toBeNull();
    expect(manualAmountMinor("1.234")).toBeNull();
    expect(manualAmountMinor("-500")).toBeNull();
    expect(manualAmountMinor("1 000")).toBeNull();
  });
});

describe("manualReceiptAllowed", () => {
  it("allows PNG, JPEG and PDF receipts within the size limit", () => {
    expect(manualReceiptAllowed(receipt())).toBe(true);
    expect(manualReceiptAllowed(receipt({ mimeType: "image/jpeg" }))).toBe(true);
    expect(manualReceiptAllowed(receipt({ mimeType: "application/pdf" }))).toBe(true);
    expect(manualReceiptAllowed(receipt({ size: MANUAL_RECEIPT_MAX_BYTES }))).toBe(true);
  });

  it("rejects empty, oversized or wrong-type receipts", () => {
    expect(manualReceiptAllowed(receipt({ size: 0 }))).toBe(false);
    expect(manualReceiptAllowed(receipt({ size: MANUAL_RECEIPT_MAX_BYTES + 1 }))).toBe(false);
    expect(manualReceiptAllowed(receipt({ mimeType: "image/gif" }))).toBe(false);
    expect(manualReceiptAllowed(receipt({ mimeType: "text/plain" }))).toBe(false);
    expect(manualReceiptAllowed(receipt({ mimeType: "" }))).toBe(false);
  });
});

describe("manual payment schema", () => {
  const schema = createManualPaymentSchema({
    amount: "invalid amount",
    receipt: "invalid receipt",
  });

  it("accepts a complete top-up", () => {
    const result = schema.safeParse({
      amount: "5000",
      method: "BaridiMob",
      reference: "TRX-1",
      receipt: receipt(),
    });
    expect(result.success).toBe(true);
  });

  it("rejects a bad amount, a missing method, a long reference or a bad receipt", () => {
    const base = { amount: "5000", method: "BaridiMob", reference: "", receipt: receipt() };
    expect(schema.safeParse({ ...base, amount: "50" }).success).toBe(false);
    expect(schema.safeParse({ ...base, method: "" }).success).toBe(false);
    expect(schema.safeParse({ ...base, reference: "x".repeat(161) }).success).toBe(false);
    expect(schema.safeParse({ ...base, receipt: null }).success).toBe(false);
    expect(schema.safeParse({ ...base, receipt: receipt({ mimeType: "image/gif" }) }).success).toBe(
      false,
    );
  });
});

describe("manual review schema", () => {
  it("requires a reason only for a rejection", () => {
    const rejected = createManualReviewSchema("rejected", "reason required");
    expect(rejected.safeParse({ reason: "" }).success).toBe(false);
    expect(rejected.safeParse({ reason: "  " }).success).toBe(false);
    expect(rejected.safeParse({ reason: "No transfer received" }).success).toBe(true);

    const approved = createManualReviewSchema("approved", "reason required");
    expect(approved.safeParse({ reason: "" }).success).toBe(true);
    expect(approved.safeParse({ reason: "x".repeat(501) }).success).toBe(false);
  });
});

describe("manualPaymentFingerprint", () => {
  const draft = {
    amountMinor: 500_000,
    method: "BaridiMob",
    reference: "TRX-1",
    receipt: receipt(),
  };

  it("is stable for an unchanged payload and changes with any field", () => {
    const fingerprint = manualPaymentFingerprint(draft);
    expect(manualPaymentFingerprint({ ...draft })).toBe(fingerprint);
    expect(manualPaymentFingerprint({ ...draft, amountMinor: 600_000 })).not.toBe(fingerprint);
    expect(manualPaymentFingerprint({ ...draft, method: "Bank transfer" })).not.toBe(fingerprint);
    expect(manualPaymentFingerprint({ ...draft, reference: "TRX-2" })).not.toBe(fingerprint);
    expect(
      manualPaymentFingerprint({ ...draft, receipt: receipt({ name: "other.png" }) }),
    ).not.toBe(fingerprint);
    expect(manualPaymentFingerprint({ ...draft, receipt: receipt({ size: 2048 }) })).not.toBe(
      fingerprint,
    );
    expect(manualPaymentFingerprint({ ...draft, receipt: receipt({ lastModified: 2 }) })).not.toBe(
      fingerprint,
    );
  });
});

describe("filterManualReviewQueue", () => {
  const items = [
    { id: "1", ownerId: "user-1", ownerEmail: "Guest@Example.local" },
    { id: "2", ownerId: "user-2", ownerEmail: null },
  ];

  it("matches the account email or id case-insensitively", () => {
    expect(filterManualReviewQueue(items, "guest@example")?.map((item) => item.id)).toEqual(["1"]);
    expect(filterManualReviewQueue(items, "USER-2")?.map((item) => item.id)).toEqual(["2"]);
    expect(filterManualReviewQueue(items, "nobody")?.length).toBe(0);
  });

  it("returns every item for an empty query and passes undefined through", () => {
    expect(filterManualReviewQueue(items, "  ")).toBe(items);
    expect(filterManualReviewQueue(undefined, "guest")).toBeUndefined();
  });
});

describe("formatReceiptSize", () => {
  it("formats bytes, kilobytes and megabytes", () => {
    expect(formatReceiptSize(512)).toBe("512 B");
    expect(formatReceiptSize(2048)).toBe("2.0 KB");
    expect(formatReceiptSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
