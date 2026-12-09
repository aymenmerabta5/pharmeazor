/**
 * Exact rational arithmetic and a small UCUM-like unit table for dose maths.
 *
 * A dose calculation is a clinical number, so it is never computed in binary
 * floating point: `0.1 mg + 0.2 mg` must be `0.3 mg`, not `0.30000000000000004`.
 * Every value is a reduced fraction of BigInt, and formatting is the only place
 * a decimal appears.
 *
 * The unit table is deliberately small. It covers the units the Algerian
 * corpus states for a weight-based dose, and an unknown unit is refused rather
 * than guessed: a wrong unit is a wrong dose.
 */

export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  let a = absolute(left);
  let b = absolute(right);
  while (b !== 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a === 0n ? 1n : a;
}

/** A reduced fraction with a positive denominator. */
export function rational(numerator: bigint, denominator: bigint = 1n): Rational {
  if (denominator === 0n) throw new Error("A rational denominator cannot be zero");
  const sign = denominator < 0n ? -1n : 1n;
  const divisor = greatestCommonDivisor(numerator, denominator);
  return {
    numerator: (sign * numerator) / divisor,
    denominator: (sign * denominator) / divisor,
  };
}

/** Parse a decimal written with a dot or a comma. */
export function parseDecimal(text: string): Rational | null {
  const trimmed = text.trim().replace(/\s+/gu, "");
  if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/u.test(trimmed)) return null;
  const sign = trimmed.startsWith("-") ? -1n : 1n;
  const unsigned = trimmed.replace(/^[+-]/u, "").replace(",", ".");
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const digits = `${whole}${fraction}` || "0";
  return rational(sign * BigInt(digits), 10n ** BigInt(fraction.length));
}

export function add(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function subtract(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator - right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function multiply(left: Rational, right: Rational): Rational {
  return rational(left.numerator * right.numerator, left.denominator * right.denominator);
}

export function divide(left: Rational, right: Rational): Rational {
  if (right.numerator === 0n) throw new Error("Cannot divide by zero");
  return rational(left.numerator * right.denominator, left.denominator * right.numerator);
}

/** Negative when `left` is smaller, zero when equal, positive when larger. */
export function compare(left: Rational, right: Rational): number {
  const difference = left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function isZero(value: Rational): boolean {
  return value.numerator === 0n;
}

/**
 * Render a fraction as a decimal with at most `maxDecimals` places.
 *
 * An exact decimal is always rendered exactly; a repeating fraction is rounded
 * half-up at the requested precision and the caller sees the rounded text.
 */
export function formatRational(value: Rational, maxDecimals = 4): string {
  if (value.denominator === 1n) return value.numerator.toString();
  const negative = value.numerator < 0n;
  const numerator = absolute(value.numerator);
  const scale = 10n ** BigInt(maxDecimals);
  const scaled = numerator * scale;
  let quotient = scaled / value.denominator;
  const remainder = scaled % value.denominator;
  if (remainder * 2n >= value.denominator) quotient += 1n;
  const digits = quotient.toString().padStart(maxDecimals + 1, "0");
  const whole = digits.slice(0, digits.length - maxDecimals);
  const fraction = digits.slice(digits.length - maxDecimals).replace(/0+$/u, "");
  const rendered = fraction.length > 0 ? `${whole}.${fraction}` : whole;
  return negative ? `-${rendered}` : rendered;
}

/** A 4-decimal rendering that keeps the value readable inside a sentence. */
export function formatQuantity(value: Rational, unit: string): string {
  return `${formatRational(value)} ${unit}`;
}

export const DOSE_UNITS = ["mg", "g", "µg", "kg", "ml", "l", "ui"] as const;

export type DoseUnit = (typeof DOSE_UNITS)[number];

export type DoseDimension = "mass" | "volume" | "activity";

interface UnitDefinition {
  readonly unit: DoseUnit;
  readonly dimension: DoseDimension;
  /** Size of one unit in the dimension's base unit. */
  readonly toBase: Rational;
}

const KILO = rational(1000n);
const MILLI = rational(1n, 1000n);

const UNITS: Readonly<Record<DoseUnit, UnitDefinition>> = {
  // Mass base is the milligram.
  µg: { unit: "µg", dimension: "mass", toBase: MILLI },
  mg: { unit: "mg", dimension: "mass", toBase: rational(1n) },
  g: { unit: "g", dimension: "mass", toBase: KILO },
  kg: { unit: "kg", dimension: "mass", toBase: rational(1_000_000n) },
  // Volume base is the millilitre.
  ml: { unit: "ml", dimension: "volume", toBase: rational(1n) },
  l: { unit: "l", dimension: "volume", toBase: KILO },
  // Activity has no conversion: an international unit is not a mass.
  ui: { unit: "ui", dimension: "activity", toBase: rational(1n) },
};

const ALIASES: Readonly<Record<string, DoseUnit>> = {
  mg: "mg",
  milligram: "mg",
  milligrams: "mg",
  milligramme: "mg",
  milligrammes: "mg",
  g: "g",
  gram: "g",
  grams: "g",
  gramme: "g",
  grammes: "g",
  µg: "µg",
  μg: "µg",
  mcg: "µg",
  microgram: "µg",
  micrograms: "µg",
  microgramme: "µg",
  microgrammes: "µg",
  ml: "ml",
  milliliter: "ml",
  milliliters: "ml",
  millilitre: "ml",
  millilitres: "ml",
  l: "l",
  liter: "l",
  liters: "l",
  litre: "l",
  litres: "l",
  ui: "ui",
  iu: "ui",
  "unité internationale": "ui",
  "unités internationales": "ui",
  "international unit": "ui",
  "international units": "ui",
};

/** Resolve a written unit, or null when the table does not know it. */
export function doseUnit(value: string): DoseUnit | null {
  const key = value.trim().toLowerCase();
  return ALIASES[key] ?? null;
}

export function unitDimension(unit: DoseUnit): DoseDimension {
  return UNITS[unit].dimension;
}

/** Convert a value between two units of the same dimension. */
export function convert(value: Rational, from: DoseUnit, to: DoseUnit): Rational | null {
  const source = UNITS[from];
  const target = UNITS[to];
  if (source.dimension !== target.dimension) return null;
  return divide(multiply(value, source.toBase), target.toBase);
}

/** Order two units of the same dimension for a sanity bound. */
export function inBaseUnit(value: Rational, unit: DoseUnit): Rational {
  return multiply(value, UNITS[unit].toBase);
}
