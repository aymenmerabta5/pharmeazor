import { describe, expect, it } from "bun:test";
import { calculateDose, describeDose } from "@repo/modules/clinical";
import { add, formatRational, parseDecimal } from "@repo/modules/clinical";

describe("exact decimal arithmetic", () => {
  it("adds decimals without binary floating-point drift", () => {
    const sum = add(parseDecimal("0.1")!, parseDecimal("0.2")!);
    expect(formatRational(sum)).toBe("0.3");
  });

  it("renders a repeating fraction at the requested precision", () => {
    const third = { numerator: 1n, denominator: 3n };
    expect(formatRational(third, 2)).toBe("0.33");
    expect(formatRational(third, 4)).toBe("0.3333");
  });
});

describe("calculate_dose compute mode", () => {
  it("computes the 18 kg paediatric dose at 15 mg/kg", () => {
    const result = calculateDose({ mode: "compute", weightKg: "18", dosePerKg: "15", unit: "mg" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.perDose).toEqual({ value: "270", unit: "mg" });
    expect(result.capApplied).toBe(false);
    expect(result.uncappedPerDose).toBeNull();
    expect(result.steps[0]).toBe("15 mg/kg × 18 kg = 270 mg");
    expect(result.notice).toContain("pharmacist review");
  });

  it("multiplies by the daily frequency", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      dosesPerDay: "3",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.perDay).toEqual({ value: "810", unit: "mg" });
    expect(describeDose(result)).toBe("270 mg per dose, 810 mg/day");
  });

  it("converts a dose to millilitres with the stated concentration", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      concentration: { amount: "120", unit: "mg", volumeMl: "5" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.volumePerDose).toEqual({ value: "11.25", unit: "ml" });
  });

  it("applies a caller-supplied cap and keeps the uncapped value visible", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      maxDose: { amount: "240", unit: "mg" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.perDose).toEqual({ value: "240", unit: "mg" });
    expect(result.uncappedPerDose).toEqual({ value: "270", unit: "mg" });
    expect(result.maxDose).toEqual({ value: "240", unit: "mg" });
    expect(result.capApplied).toBe(true);
  });

  it("does not cap when the weight-based dose is already below the maximum", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "10",
      dosePerKg: "15",
      unit: "mg",
      maxDose: { amount: "240", unit: "mg" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.perDose).toEqual({ value: "150", unit: "mg" });
    expect(result.capApplied).toBe(false);
    expect(result.uncappedPerDose).toBeNull();
  });

  it("compares a cap in a different unit of the same dimension", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      maxDose: { amount: "0.25", unit: "g" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.perDose).toEqual({ value: "250", unit: "mg" });
    expect(result.capApplied).toBe(true);
  });

  it("never invents a maximum when none was supplied", () => {
    const result = calculateDose({ mode: "compute", weightKg: "18", dosePerKg: "20", unit: "mg" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.maxDose).toBeNull();
    expect(result.perDose).toEqual({ value: "360", unit: "mg" });
  });
});

describe("calculate_dose verify mode", () => {
  it("reports a stated dose that does not match the computed one", () => {
    const result = calculateDose({
      mode: "verify",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      statedDose: { amount: "300", unit: "mg" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.verification).not.toBeNull();
    expect(result.verification?.matches).toBe(false);
    expect(result.verification?.direction).toBe("over");
    expect(result.verification?.difference).toEqual({ value: "30", unit: "mg" });
  });

  it("reports a match when the stated dose equals the computed one in another unit", () => {
    const result = calculateDose({
      mode: "verify",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      statedDose: { amount: "0.27", unit: "g" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.verification?.matches).toBe(true);
    expect(result.verification?.direction).toBe("equal");
  });

  it("verifies the capped dose, not the uncapped one", () => {
    const result = calculateDose({
      mode: "verify",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      maxDose: { amount: "240", unit: "mg" },
      statedDose: { amount: "240", unit: "mg" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.verification?.matches).toBe(true);
    expect(result.perDose).toEqual({ value: "240", unit: "mg" });
  });

  it("refuses verify mode without a stated dose", () => {
    const result = calculateDose({ mode: "verify", weightKg: "18", dosePerKg: "15", unit: "mg" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("stated_dose_required");
  });
});

describe("calculate_dose refusals", () => {
  it("refuses a non-positive or unparseable weight", () => {
    for (const weightKg of ["0", "-3", "dix-huit"]) {
      const result = calculateDose({ mode: "compute", weightKg, dosePerKg: "15", unit: "mg" });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe("invalid_weight");
    }
  });

  it("refuses an unknown unit instead of guessing", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "15",
      unit: "comprimé",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("unknown_unit");
  });

  it("refuses a cap in another dimension", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "100",
      unit: "ui",
      maxDose: { amount: "240", unit: "mg" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("unit_mismatch");
  });

  it("refuses a concentration without a positive volume", () => {
    const result = calculateDose({
      mode: "compute",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      concentration: { amount: "120", unit: "mg", volumeMl: "0" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("invalid_concentration");
  });

  it("refuses an invalid frequency", () => {
    for (const dosesPerDay of ["0", "1.5", "25"]) {
      const result = calculateDose({
        mode: "compute",
        weightKg: "18",
        dosePerKg: "15",
        unit: "mg",
        dosesPerDay,
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe("invalid_frequency");
    }
  });

  it("refuses a stated dose in another dimension", () => {
    const result = calculateDose({
      mode: "verify",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
      statedDose: { amount: "2", unit: "ml" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("unit_mismatch");
  });

  it("describes a refusal without throwing", () => {
    const result = calculateDose({ mode: "compute", weightKg: "0", dosePerKg: "15", unit: "mg" });
    expect(describeDose(result)).toContain("invalid_weight");
  });
});
