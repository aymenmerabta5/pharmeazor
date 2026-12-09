import { defineTool } from "eve/tools";
import { z } from "zod";

import { calculateDose } from "@repo/modules/clinical";

/**
 * Exact weight-based dose arithmetic, exposed as a tool.
 *
 * The model is not allowed to multiply a dose itself: a clinical number it
 * computes in prose is a number no evidence produced, and the citation guard
 * will reject it. This tool takes the values the retrieved passage states,
 * performs the arithmetic in exact rationals, and returns the steps so the
 * model can reproduce them verbatim.
 *
 * It never chooses a dose. `dosePerKg`, the frequency, the maximum and the
 * concentration must come from the passage or from the prescriber; when one is
 * missing, the model must say so rather than supplying a familiar regimen.
 */

const decimal = z.union([z.string().min(1).max(32), z.number()]);
const unit = z.string().min(1).max(32);

const concentration = z.object({
  amount: decimal.describe("Amount of medicine in the stated volume, from the product."),
  unit,
  volumeMl: decimal.describe("Volume in millilitres that contains that amount."),
});

const dose = z.object({ amount: decimal, unit });

export default defineTool({
  description:
    "Compute a weight-based dose exactly, or verify a stated dose against it. " +
    "Use this for every dose calculation instead of doing arithmetic in the answer: " +
    "the result is exact (no floating-point drift) and carries the steps you can quote. " +
    "Supply dosePerKg, the frequency, the maximum, and the concentration only when the user " +
    "or a retrieved passage states them. Never choose a standard regimen, a maximum, or an " +
    "interval yourself; if one is missing, ask for it or state that the corpus does not " +
    "provide it. " +
    "Mode `compute` multiplies dosePerKg by weightKg, applies a maximum only if one is given, " +
    "and converts to a volume only if a concentration is given. " +
    "Mode `verify` also requires statedDose: it returns the same computed dose plus `matches`, " +
    "`difference`, and `direction`. If matches is false, tell the user the stated dose does not " +
    "match the weight-based calculation and quote both values; never adjust the calculation to " +
    "agree with the stated dose. " +
    "A refusal (`ok: false`) names the invalid input; report it and do not substitute a value. " +
    "Every successful result carries a pharmacist-review notice; repeat it in the answer. " +
    "This tool computes a dose; it does not establish an indication, a contraindication, or a " +
    "maximum. Those come from `search_medical_corpus` and their chunkIds must still be cited.",
  inputSchema: z.object({
    mode: z
      .enum(["compute", "verify"])
      .describe("`compute` returns the dose; `verify` also checks a stated dose against it."),
    weightKg: decimal.describe("Patient weight in kilograms, as stated by the user."),
    dosePerKg: decimal.describe("Dose per kilogram from the source passage, for example 15."),
    unit: unit.describe("Unit of the per-kg dose: mg, g, µg, or ui."),
    dosesPerDay: decimal
      .optional()
      .describe("Number of doses per day, only when the source or prescriber states it."),
    concentration: concentration
      .optional()
      .describe("Product concentration, only when the source states it."),
    maxDose: dose
      .optional()
      .describe("Maximum single dose stated by the source or prescriber. Never invent one."),
    statedDose: dose.optional().describe("The dose being checked, required when mode is `verify`."),
  }),
  async execute(input) {
    const asDecimal = (value: string | number): string =>
      typeof value === "number" ? String(value) : value;

    return calculateDose({
      mode: input.mode,
      weightKg: asDecimal(input.weightKg),
      dosePerKg: asDecimal(input.dosePerKg),
      unit: input.unit,
      ...(input.dosesPerDay === undefined ? {} : { dosesPerDay: asDecimal(input.dosesPerDay) }),
      ...(input.concentration === undefined
        ? {}
        : {
            concentration: {
              amount: asDecimal(input.concentration.amount),
              unit: input.concentration.unit,
              volumeMl: asDecimal(input.concentration.volumeMl),
            },
          }),
      ...(input.maxDose === undefined
        ? {}
        : { maxDose: { amount: asDecimal(input.maxDose.amount), unit: input.maxDose.unit } }),
      ...(input.statedDose === undefined
        ? {}
        : {
            statedDose: {
              amount: asDecimal(input.statedDose.amount),
              unit: input.statedDose.unit,
            },
          }),
    });
  },
});
