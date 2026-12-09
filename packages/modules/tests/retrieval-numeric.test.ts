import { describe, expect, it } from "bun:test";
import {
  normalizeNumericDigits,
  numericClaimSet,
  numericClaims,
  significantNumericClaims,
  unsupportedNumericClaims,
} from "@repo/modules/retrieval";

describe("numeric claim extraction", () => {
  it("normalizes Arabic-Indic, Extended Arabic-Indic and fullwidth digits", () => {
    expect(normalizeNumericDigits("٥٠٠")).toBe("500");
    expect(normalizeNumericDigits("۵۰۰")).toBe("500");
    expect(normalizeNumericDigits("５００")).toBe("500");
  });

  it("keeps the written token and the comparable value", () => {
    const claims = numericClaims("La dose est de 1,5 g puis 500 mg.");
    expect(claims.map((claim) => claim.value)).toEqual(["1,5", "500"]);
    expect(claims.map((claim) => claim.normalized)).toEqual(["1.5", "500"]);
  });

  it("treats a lone digit as insignificant but a digit with a unit as a claim", () => {
    expect(
      significantNumericClaims("Prendre 3 fois par jour.").map((claim) => claim.value),
    ).toEqual([]);
    expect(significantNumericClaims("Prendre 3 mg par jour.").map((claim) => claim.value)).toEqual([
      "3",
    ]);
    expect(significantNumericClaims("Prendre 10 comprimés.").map((claim) => claim.value)).toEqual([
      "10",
    ]);
  });

  it("recognises Arabic unit words after a number", () => {
    expect(significantNumericClaims("جرعة 5 ملغ").map((claim) => claim.value)).toEqual(["5"]);
  });

  it("collects every token of an evidence set, including citation-stamp dates", () => {
    const allowed = numericClaimSet([
      "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21",
      "La dose est de 500 mg.",
      null,
      undefined,
    ]);
    expect(allowed.has("2021")).toBe(true);
    expect(allowed.has("11")).toBe(true);
    expect(allowed.has("500")).toBe(true);
  });
});

describe("unsupported numeric claims", () => {
  const allowed = numericClaimSet([
    "La dose est de 500 mg par prise, 2 fois par jour, chez l'enfant de 18 kg.",
  ]);

  it("accepts a number the evidence states", () => {
    expect(unsupportedNumericClaims("Donner 500 mg, 2 fois par jour.", allowed)).toEqual([]);
  });

  it("reports a number the evidence does not state", () => {
    expect(unsupportedNumericClaims("Donner 750 mg, 2 fois par jour.", allowed)).toEqual(["750"]);
  });

  it("reports a new decimal value", () => {
    expect(unsupportedNumericClaims("Donner 12,5 mg/kg.", allowed)).toEqual(["12,5"]);
  });

  it("reports each invented number once, in first-appearance order", () => {
    expect(unsupportedNumericClaims("750 mg puis 750 mg, enfin 1000 mg.", allowed)).toEqual([
      "750",
      "1000",
    ]);
  });

  it("ignores a bare digit that is not a clinical quantity", () => {
    expect(unsupportedNumericClaims("Il y a 3 raisons.", allowed)).toEqual([]);
  });

  it("normalizes Arabic-Indic digits before comparing", () => {
    expect(unsupportedNumericClaims("٧٥٠ mg", allowed)).toEqual(["750"]);
  });
});
