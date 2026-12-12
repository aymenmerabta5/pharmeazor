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
    expect(significantNumericClaims("Il y a 3 raisons.").map((claim) => claim.value)).toEqual([]);
    expect(significantNumericClaims("Prendre 3 mg par jour.").map((claim) => claim.value)).toEqual([
      "3",
    ]);
    expect(significantNumericClaims("Prendre 10 comprimés.").map((claim) => claim.value)).toEqual([
      "10",
    ]);
  });

  it("treats a single-digit duration or frequency as a claim", () => {
    // A regimen `3 fois par jour` is a clinical instruction, unlike a bare 3.
    expect(
      significantNumericClaims("Prendre 3 fois par jour.").map((claim) => claim.value),
    ).toEqual(["3"]);
    expect(
      significantNumericClaims("Prendre 2 fois par jour.").map((claim) => claim.value),
    ).toEqual(["2"]);
    expect(
      significantNumericClaims("Espacer les prises de 4 heures.").map((claim) => claim.value),
    ).toEqual(["4"]);
    expect(significantNumericClaims("Attendre 1 heure.").map((claim) => claim.value)).toEqual([
      "1",
    ]);
    expect(significantNumericClaims("Pendant 3 jours.").map((claim) => claim.value)).toEqual(["3"]);
    expect(significantNumericClaims("Pendant 1 jour.").map((claim) => claim.value)).toEqual(["1"]);
  });

  it("checks single-digit durations against the evidence like any other claim", () => {
    expect(unsupportedNumericClaims("Prendre 4 heures après le repas.", [])).toEqual(["4"]);
    expect(
      unsupportedNumericClaims(
        "Prendre 4 heures après le repas.",
        numericClaimSet(["Toutes les 4 heures."]),
      ),
    ).toEqual([]);
    expect(
      unsupportedNumericClaims("Prendre 2 fois par jour.", numericClaimSet(["1 fois par jour."])),
    ).toEqual(["2"]);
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

  it("keeps digits inside a reference token out of both sides of the check", () => {
    const prose = "La section DOC002 et le code N02BE01 sont cités, voir aussi (MED009).";
    expect(significantNumericClaims(prose)).toEqual([]);
    expect(unsupportedNumericClaims(prose, numericClaimSet(["La dose est de 500 mg."]))).toEqual(
      [],
    );
    const allowed = numericClaimSet(["Voir la section DOC002 du RCP."]);
    expect(allowed.has("002")).toBe(false);
  });

  it("still treats a quantity written against its unit as a claim", () => {
    expect(significantNumericClaims("Donner 500mg puis 30mL.").map((claim) => claim.value)).toEqual(
      ["500", "30"],
    );
  });

  it("treats a zero-padded integer as a reference, never a quantity", () => {
    expect(significantNumericClaims("Voir la section 002 puis le lot 05.")).toEqual([]);
    expect(unsupportedNumericClaims("Voir 002.", new Set())).toEqual([]);
    expect(numericClaimSet(["Numéro 007"]).has("007")).toBe(false);
    // A decimal that starts with zero is still a quantity.
    expect(significantNumericClaims("0,5 mg").map((claim) => claim.value)).toEqual(["0,5"]);
  });

  it("counts a zero-padded integer once a unit follows it", () => {
    const claims = significantNumericClaims("Donner 05 mg.");
    expect(claims.map((claim) => claim.value)).toEqual(["05"]);
    expect(claims.map((claim) => claim.normalized)).toEqual(["5"]);
    expect(claims.map((claim) => claim.dimension)).toEqual(["mg"]);
    expect(unsupportedNumericClaims("Donner 05 mg.", numericClaimSet(["5 mg"]))).toEqual([]);
    // The bare form stays a reference, with or without a following unit word.
    expect(significantNumericClaims("Voir le lot 05.")).toEqual([]);
  });

  it("carries the folded dimension of each claim", () => {
    const claims = numericClaims(
      "500 mg, 250 ml, 5 mcg, 12,5 mg/kg, 2,4 %, 3 fois, 1 cp, 4 heures.",
    );
    expect(claims.map((claim) => claim.dimension)).toEqual([
      "mg",
      "ml",
      "mcg",
      "mg/kg",
      "%",
      "fois",
      "cp",
      "h",
    ]);
    expect(numericClaims("500 milligrammes").map((claim) => claim.dimension)).toEqual(["mg"]);
    expect(numericClaims("500 µg").map((claim) => claim.dimension)).toEqual(["mcg"]);
    expect(numericClaims("250 millilitres").map((claim) => claim.dimension)).toEqual(["ml"]);
    expect(numericClaims("2 comprimés").map((claim) => claim.dimension)).toEqual(["cp"]);
  });

  it("keeps a space-grouped thousands claim whole", () => {
    const claims = significantNumericClaims("La dose maximale est de 4 000 mg.");
    expect(claims.map((claim) => claim.normalized)).toEqual(["4000"]);
    expect(unsupportedNumericClaims("4 000 mg", numericClaimSet(["4000 mg"]))).toEqual([]);
    expect(unsupportedNumericClaims("4 000 mg", numericClaimSet(["500 mg"]))).toEqual(["4 000"]);
  });

  it("treats counts and frequencies after a number as claims", () => {
    expect(significantNumericClaims("Prendre 1 cp.").map((claim) => claim.normalized)).toEqual([
      "1",
    ]);
    expect(significantNumericClaims("Prendre 2 gélules.").map((claim) => claim.normalized)).toEqual(
      ["2"],
    );
    expect(
      significantNumericClaims("Prendre 2 × 500 mg.").map((claim) => claim.normalized),
    ).toEqual(["2", "500"]);
    expect(significantNumericClaims("Posologie 3/j.").map((claim) => claim.dimension)).toEqual([
      "/j",
    ]);
    expect(
      significantNumericClaims("Renouveler 2 par semaine.").map((claim) => claim.normalized),
    ).toEqual(["2"]);
    expect(significantNumericClaims("Take 3 per day.").map((claim) => claim.normalized)).toEqual([
      "3",
    ]);
    expect(significantNumericClaims("Take 2 daily.").map((claim) => claim.normalized)).toEqual([
      "2",
    ]);
  });

  it("counts a spelled-out number only when a unit or frequency follows", () => {
    const claim = significantNumericClaims("Prendre deux fois par jour.")[0]!;
    expect(claim.normalized).toBe("2");
    expect(claim.dimension).toBe("fois");
    expect(significantNumericClaims("one tablet daily").map((c) => c.normalized)).toEqual(["1"]);
    expect(significantNumericClaims("un médicament").map((c) => c.normalized)).toEqual([]);
    expect(significantNumericClaims("one moment please").map((c) => c.normalized)).toEqual([]);
    expect(significantNumericClaims("une dose de 500 mg").map((c) => c.normalized)).toEqual([
      "500",
    ]);
    expect(
      unsupportedNumericClaims(
        "Prendre deux fois par jour.",
        numericClaimSet(["2 fois par jour."]),
      ),
    ).toEqual([]);
    expect(
      unsupportedNumericClaims(
        "Prendre deux fois par jour.",
        numericClaimSet(["1 fois par jour."]),
      ),
    ).toEqual(["deux"]);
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

  it("fails when the evidence states the value in a different unit", () => {
    // The validated repro: equal values, different dimensions.
    expect(unsupportedNumericClaims("Donner 500 mg.", numericClaimSet(["500 ml"]))).toEqual([
      "500",
    ]);
    expect(unsupportedNumericClaims("Donner 500 ml.", numericClaimSet(["500 mg"]))).toEqual([
      "500",
    ]);
    expect(unsupportedNumericClaims("Donner 500 mg.", numericClaimSet(["500 mcg"]))).toEqual([
      "500",
    ]);
    expect(unsupportedNumericClaims("Donner 500 mg.", numericClaimSet(["500 µg"]))).toEqual([
      "500",
    ]);
  });

  it("accepts the same value in a folded synonym of the same unit", () => {
    expect(
      unsupportedNumericClaims("Donner 500 mg.", numericClaimSet(["500 milligrammes"])),
    ).toEqual([]);
    expect(unsupportedNumericClaims("Donner 500 mcg.", numericClaimSet(["500 µg"]))).toEqual([]);
    expect(
      unsupportedNumericClaims("Donner 500 ml.", numericClaimSet(["500 millilitres"])),
    ).toEqual([]);
    expect(unsupportedNumericClaims("Donner 2 cp.", numericClaimSet(["2 comprimés"]))).toEqual([]);
  });

  it("compares a compound dimension as a whole string", () => {
    expect(unsupportedNumericClaims("Donner 12,5 mg/kg.", numericClaimSet(["12,5 mg/kg"]))).toEqual(
      [],
    );
    expect(unsupportedNumericClaims("Donner 12,5 mg/kg.", numericClaimSet(["12,5 mg"]))).toEqual([
      "12,5",
    ]);
    expect(unsupportedNumericClaims("Donner 12,5 mg.", numericClaimSet(["12,5 mg/kg"]))).toEqual([
      "12,5",
    ]);
  });

  it("lets a bare allowed value ground a bare answer number", () => {
    // A passage that states the value without a unit still grounds it, and a
    // hand-built plain allowed list keeps the value-only behaviour.
    expect(unsupportedNumericClaims("Donner 500.", numericClaimSet(["500 ml"]))).toEqual([]);
    expect(unsupportedNumericClaims("Donner 500 mg.", numericClaimSet(["dose 500"]))).toEqual([]);
    expect(unsupportedNumericClaims("Donner 500 mg.", ["500"])).toEqual([]);
    expect(unsupportedNumericClaims("Donner 500 mg.", ["500|ml"])).toEqual(["500"]);
  });
});
