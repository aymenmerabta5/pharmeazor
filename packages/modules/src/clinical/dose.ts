/**
 * Deterministic weight-based dose arithmetic.
 *
 * A dose is a clinical number, so the model never does the multiplication: it
 * supplies the values the retrieved passage states and this module computes
 * exactly, or refuses. Every input is a decimal string, every operation is a
 * rational, and the only rounding happens when a value is rendered for display.
 *
 * Two rules keep the tool from becoming a dosing authority:
 *
 * - It never supplies a maximum, an interval, or a regimen. A cap is applied
 *   only when the caller passes one, and the uncapped value stays in the
 *   result so the reader can see what the cap changed.
 * - It never converts between dimensions. A mass dose cannot be expressed in
 *   millilitres without a concentration, and an international unit is not a
 *   mass; an incompatible request is refused with a code, not guessed.
 *
 * The output is a structured record plus the arithmetic steps, so the model
 * can quote the calculation instead of paraphrasing it and the trace can show
 * exactly what was multiplied.
 */

import {
  compare,
  convert,
  divide,
  doseUnit,
  formatRational,
  isZero,
  multiply,
  parseDecimal,
  rational,
  subtract,
  unitDimension,
  type DoseUnit,
  type Rational,
} from "./units";

/** Every result carries this; it is not a substitute for clinical review. */
export const DOSE_NOTICE =
  "Clinical decision support only: verify the product's approved dose, concentration and " +
  "interval, and have a pharmacist review the calculation before administration.";

export type DoseRefusalCode =
  | "invalid_weight"
  | "invalid_dose"
  | "invalid_frequency"
  | "unknown_unit"
  | "unit_mismatch"
  | "invalid_concentration"
  | "invalid_max_dose"
  | "invalid_stated_dose"
  | "stated_dose_required";

export interface DoseRefusal {
  readonly ok: false;
  readonly code: DoseRefusalCode;
  readonly message: string;
}

export interface DoseQuantity {
  readonly value: string;
  readonly unit: string;
}

export interface DoseVerification {
  /** The dose the clinician stated, converted to the computed unit. */
  readonly stated: DoseQuantity;
  readonly computed: DoseQuantity;
  readonly matches: boolean;
  /** `stated − computed`, signed; zero when the two match. */
  readonly difference: DoseQuantity;
  readonly direction: "under" | "over" | "equal";
}

export interface DoseOutcome {
  readonly ok: true;
  readonly mode: "compute" | "verify";
  readonly weightKg: string;
  readonly dosePerKg: string;
  readonly unit: DoseUnit;
  /** The administered dose after any caller-supplied cap. */
  readonly perDose: DoseQuantity;
  /** The uncapped weight-based result, present only when a cap applied. */
  readonly uncappedPerDose: DoseQuantity | null;
  readonly maxDose: DoseQuantity | null;
  readonly capApplied: boolean;
  readonly dosesPerDay: number | null;
  readonly perDay: DoseQuantity | null;
  readonly volumePerDose: DoseQuantity | null;
  readonly verification: DoseVerification | null;
  /** The arithmetic, one deterministic line per step. */
  readonly steps: readonly string[];
  readonly notice: string;
}

export type DoseResult = DoseOutcome | DoseRefusal;

export interface DoseConcentration {
  /** Mass or activity of the medicine in the volume. */
  readonly amount: string;
  readonly unit: string;
  readonly volumeMl: string;
}

export interface DoseInput {
  readonly mode: "compute" | "verify";
  readonly weightKg: string;
  readonly dosePerKg: string;
  readonly unit: string;
  readonly dosesPerDay?: string;
  readonly concentration?: DoseConcentration;
  readonly maxDose?: { readonly amount: string; readonly unit: string };
  /** The dose being checked, required in verify mode. */
  readonly statedDose?: { readonly amount: string; readonly unit: string };
}

const ZERO = rational(0n);
const MAX_WEIGHT_KG = rational(500n);
const MAX_DOSE_PER_KG = rational(10_000n);
const MAX_DOSES_PER_DAY = 24;

function refuse(code: DoseRefusalCode, message: string): DoseRefusal {
  return { ok: false, code, message };
}

/** A strictly positive decimal, or null. */
function positiveDecimal(value: string): Rational | null {
  const parsed = parseDecimal(value);
  return parsed && compare(parsed, ZERO) > 0 ? parsed : null;
}

function quantity(value: Rational, unit: string): DoseQuantity {
  return { value: formatRational(value), unit };
}

/**
 * Compute a weight-based dose, or check a stated dose against it.
 *
 * `mode: "verify"` never recomputes a different answer to fit the stated
 * value: it returns the same deterministic result as compute mode plus the
 * signed difference, so a mismatch is visible instead of being smoothed over.
 */
export function calculateDose(input: DoseInput): DoseResult {
  const weight = positiveDecimal(input.weightKg);
  if (!weight || compare(weight, MAX_WEIGHT_KG) > 0) {
    return refuse("invalid_weight", "weightKg must be a positive decimal no greater than 500 kg.");
  }

  const unit = doseUnit(input.unit);
  if (!unit) {
    return refuse("unknown_unit", `Unsupported dose unit ${JSON.stringify(input.unit)}.`);
  }

  const dosePerKg = positiveDecimal(input.dosePerKg);
  if (!dosePerKg || compare(dosePerKg, MAX_DOSE_PER_KG) > 0) {
    return refuse(
      "invalid_dose",
      `dosePerKg must be a positive decimal no greater than ${formatRational(MAX_DOSE_PER_KG)}.`,
    );
  }

  const steps: string[] = [];
  const perDose = multiply(dosePerKg, weight);
  steps.push(
    `${formatRational(dosePerKg)} ${unit}/kg × ${formatRational(weight)} kg = ` +
      `${formatRational(perDose)} ${unit}`,
  );

  let capped = perDose;
  let uncappedPerDose: DoseQuantity | null = null;
  let maxDose: DoseQuantity | null = null;
  let capApplied = false;
  if (input.maxDose) {
    const maximum = positiveDecimal(input.maxDose.amount);
    const maxUnit = doseUnit(input.maxDose.unit);
    if (!maximum || !maxUnit) {
      return refuse("invalid_max_dose", "maxDose must be a positive decimal with a known unit.");
    }
    if (unitDimension(maxUnit) !== unitDimension(unit)) {
      return refuse("unit_mismatch", `maxDose unit ${maxUnit} cannot be compared with ${unit}.`);
    }
    const maximumInUnit = convert(maximum, maxUnit, unit);
    if (!maximumInUnit) {
      return refuse("unit_mismatch", `maxDose unit ${maxUnit} cannot be compared with ${unit}.`);
    }
    maxDose = quantity(maximumInUnit, unit);
    if (compare(perDose, maximumInUnit) > 0) {
      uncappedPerDose = quantity(perDose, unit);
      capped = maximumInUnit;
      capApplied = true;
      steps.push(
        `cap: ${formatRational(perDose)} ${unit} exceeds the stated maximum ` +
          `${formatRational(maximumInUnit)} ${unit}; use ${formatRational(capped)} ${unit}`,
      );
    } else {
      steps.push(
        `cap: ${formatRational(perDose)} ${unit} does not exceed the stated maximum ` +
          `${formatRational(maximumInUnit)} ${unit}`,
      );
    }
  }

  let dosesPerDay: number | null = null;
  let perDay: DoseQuantity | null = null;
  if (input.dosesPerDay !== undefined) {
    const parsed = Number(input.dosesPerDay.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_DOSES_PER_DAY) {
      return refuse(
        "invalid_frequency",
        `dosesPerDay must be a whole number between 1 and ${MAX_DOSES_PER_DAY}.`,
      );
    }
    dosesPerDay = parsed;
    const total = multiply(capped, rational(BigInt(parsed)));
    perDay = quantity(total, unit);
    steps.push(
      `${formatRational(capped)} ${unit} × ${parsed} doses/day = ${formatRational(total)} ${unit}/day`,
    );
  }

  let volumePerDose: DoseQuantity | null = null;
  if (input.concentration) {
    const amount = positiveDecimal(input.concentration.amount);
    const volumeMl = positiveDecimal(input.concentration.volumeMl);
    const concentrationUnit = doseUnit(input.concentration.unit);
    if (!amount || !volumeMl || !concentrationUnit) {
      return refuse(
        "invalid_concentration",
        "concentration needs a positive amount, a positive volumeMl, and a known unit.",
      );
    }
    if (unitDimension(concentrationUnit) !== unitDimension(unit)) {
      return refuse(
        "unit_mismatch",
        `concentration unit ${concentrationUnit} cannot express a ${unit} dose without another conversion.`,
      );
    }
    const doseInConcentrationUnit = convert(capped, unit, concentrationUnit);
    if (!doseInConcentrationUnit) {
      return refuse(
        "unit_mismatch",
        `concentration unit ${concentrationUnit} cannot express a ${unit} dose.`,
      );
    }
    const volume = divide(multiply(doseInConcentrationUnit, volumeMl), amount);
    volumePerDose = { value: formatRational(volume), unit: "ml" };
    steps.push(
      `${formatRational(doseInConcentrationUnit)} ${concentrationUnit} ÷ ` +
        `${formatRational(amount)} ${concentrationUnit} × ${formatRational(volumeMl)} ml = ` +
        `${formatRational(volume)} ml`,
    );
  }

  let verification: DoseVerification | null = null;
  if (input.mode === "verify") {
    if (!input.statedDose) {
      return refuse("stated_dose_required", "verify mode requires statedDose.");
    }
    const stated = positiveDecimal(input.statedDose.amount);
    const statedUnit = doseUnit(input.statedDose.unit);
    if (!stated || !statedUnit) {
      return refuse(
        "invalid_stated_dose",
        "statedDose must be a positive decimal with a known unit.",
      );
    }
    if (unitDimension(statedUnit) !== unitDimension(unit)) {
      return refuse(
        "unit_mismatch",
        `statedDose unit ${statedUnit} cannot be compared with ${unit}.`,
      );
    }
    const statedInUnit = convert(stated, statedUnit, unit);
    if (!statedInUnit) {
      return refuse(
        "unit_mismatch",
        `statedDose unit ${statedUnit} cannot be compared with ${unit}.`,
      );
    }
    const difference = subtract(statedInUnit, capped);
    const order = compare(statedInUnit, capped);
    verification = {
      stated: quantity(statedInUnit, unit),
      computed: quantity(capped, unit),
      matches: isZero(difference),
      difference: quantity(difference, unit),
      direction: order < 0 ? "under" : order > 0 ? "over" : "equal",
    };
    steps.push(
      order === 0
        ? `verify: stated ${formatRational(statedInUnit)} ${unit} equals the computed dose`
        : `verify: stated ${formatRational(statedInUnit)} ${unit} is ` +
            `${order < 0 ? "below" : "above"} the computed ${formatRational(capped)} ${unit} ` +
            `by ${formatRational(difference.numerator < 0n ? subtract(ZERO, difference) : difference)} ${unit}`,
    );
  }

  return {
    ok: true,
    mode: input.mode,
    weightKg: formatRational(weight),
    dosePerKg: formatRational(dosePerKg),
    unit,
    perDose: quantity(capped, unit),
    uncappedPerDose,
    maxDose,
    capApplied,
    dosesPerDay,
    perDay,
    volumePerDose,
    verification,
    steps,
    notice: DOSE_NOTICE,
  };
}

/** Present a dose result as one compact line, for logs and tests. */
export function describeDose(result: DoseResult): string {
  if (!result.ok) return `${result.code}: ${result.message}`;
  const parts = [`${result.perDose.value} ${result.perDose.unit} per dose`];
  if (result.perDay) parts.push(`${result.perDay.value} ${result.perDay.unit}/day`);
  if (result.volumePerDose) parts.push(`${result.volumePerDose.value} ml`);
  if (result.verification && !result.verification.matches) {
    parts.push(`stated ${result.verification.stated.value} ${result.verification.stated.unit}`);
  }
  return parts.join(", ");
}
