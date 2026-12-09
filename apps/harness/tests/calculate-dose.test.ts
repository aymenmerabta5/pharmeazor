import { describe, expect, it } from "bun:test";
import type { ToolContext } from "eve/tools";

import tool from "../agent/tools/calculate_dose.ts";

/**
 * The dose tool is the only place a dose is multiplied. These tests pin the
 * demo path (18 kg at 15 mg/kg), the verify mismatch a prescriber must see,
 * and the fact that a missing input is refused instead of filled in.
 */

const ctx = { session: { auth: {} } } as unknown as ToolContext;

describe("calculate_dose tool", () => {
  it("tells the model not to choose a regimen or a maximum", () => {
    expect(tool.description).toContain("Never choose a standard regimen");
    expect(tool.description).toContain("never adjust the calculation");
    expect(tool.description).toContain("pharmacist-review notice");
  });

  it("computes the 18 kg paediatric dose", async () => {
    const result = await tool.execute(
      { mode: "compute", weightKg: "18", dosePerKg: "15", unit: "mg" },
      ctx,
    );
    expect(result).toMatchObject({
      ok: true,
      perDose: { value: "270", unit: "mg" },
      capApplied: false,
    });
  });

  it("reports a verify mismatch with both values and the direction", async () => {
    const result = await tool.execute(
      {
        mode: "verify",
        weightKg: 18,
        dosePerKg: 15,
        unit: "mg",
        statedDose: { amount: 300, unit: "mg" },
      },
      ctx,
    );
    expect(result).toMatchObject({
      ok: true,
      verification: {
        matches: false,
        direction: "over",
        stated: { value: "300", unit: "mg" },
        computed: { value: "270", unit: "mg" },
        difference: { value: "30", unit: "mg" },
      },
    });
  });

  it("accepts the stated dose in another unit of the same dimension", async () => {
    const result = await tool.execute(
      {
        mode: "verify",
        weightKg: "18",
        dosePerKg: "15",
        unit: "mg",
        statedDose: { amount: "0.27", unit: "g" },
      },
      ctx,
    );
    expect(result).toMatchObject({ ok: true, verification: { matches: true, direction: "equal" } });
  });

  it("refuses verify mode without a stated dose", async () => {
    const result = await tool.execute(
      { mode: "verify", weightKg: "18", dosePerKg: "15", unit: "mg" },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, code: "stated_dose_required" });
  });

  it("rejects an unknown mode at the schema boundary", () => {
    const schema = tool.inputSchema as unknown as {
      "~standard": {
        validate(
          value: unknown,
        ): { issues?: readonly unknown[] } | Promise<{ issues?: readonly unknown[] }>;
      };
    };
    const result = schema["~standard"].validate({
      mode: "estimate",
      weightKg: "18",
      dosePerKg: "15",
      unit: "mg",
    }) as { issues?: readonly unknown[] };
    expect(result.issues?.length).toBeGreaterThan(0);
  });
});
