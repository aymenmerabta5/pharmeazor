import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const {
  AUTHORITY_OVERLAP_DEFAULT_LIMIT,
  findAuthorityOverlapReport,
  resolveAuthorityOverlapLimit,
} = retrieval;

const {
  AUTHORITY_PRECEDENCE,
  authorityDescriptor,
  authorityLabel,
  claimScopeForSource,
  compareAuthority,
  findAuthorityOverlaps,
  isOfficialAuthority,
  numericClaims,
} = retrieval;

function chunk(
  chunkId: string,
  medicineIds: readonly string[],
  authorityLevel: number,
  overrides: Partial<{
    sectionCodes: readonly string[];
    sourceId: string;
    sourceName: string;
    content: string;
    publicationDate: string | null;
  }> = {},
) {
  return {
    chunkId,
    medicineIds,
    sectionCodes: overrides.sectionCodes ?? ["dosage"],
    sourceId: overrides.sourceId ?? "SRC",
    sourceName: overrides.sourceName ?? "Source",
    authorityLevel,
    ...(overrides.content === undefined ? {} : { content: overrides.content }),
    ...(overrides.publicationDate === undefined
      ? {}
      : { publicationDate: overrides.publicationDate }),
  };
}

describe("authority policy", () => {
  it("ranks the Algerian official sources above every other source", () => {
    expect(authorityDescriptor(1).official).toBe(true);
    expect(authorityDescriptor(2).official).toBe(false);
    expect(authorityDescriptor(3).official).toBe(false);
    expect(authorityDescriptor(4).official).toBe(false);
    expect(authorityLabel(1)).toContain("ANPP");
    expect(isOfficialAuthority(1)).toBe(true);
    expect(isOfficialAuthority(3)).toBe(false);
  });

  it("separates registration sources from clinical sources", () => {
    expect(claimScopeForSource("SANTE_MSP")).toBe("registration");
    expect(claimScopeForSource("PHARMNET_CATALOG")).toBe("registration");
    expect(claimScopeForSource("ANPP_RCP")).toBe("clinical");
    expect(claimScopeForSource("BDPM_FR")).toBe("clinical");
    expect(claimScopeForSource("an-unregistered-source")).toBe("clinical");
  });

  it("canonicalises numeric claims", () => {
    expect([...numericClaims("500 MG puis 1,5 g, 2 fois par jour")]).toEqual([
      "500 mg",
      "1.5 g",
      "2 fois",
    ]);
    expect([...numericClaims("no numbers here")]).toEqual([]);
  });

  it("treats lower numbers as higher authority", () => {
    expect(compareAuthority(1, 2)).toBeLessThan(0);
    expect(compareAuthority(3, 2)).toBeGreaterThan(0);
    expect(compareAuthority(2, 2)).toBe(0);
  });

  it("falls back to a secondary label for an unknown level", () => {
    expect(authorityDescriptor(99).official).toBe(false);
    expect(authorityLabel(99)).toBe("Unknown authority");
  });

  it("states the precedence rule in the prompt-ready constant", () => {
    expect(AUTHORITY_PRECEDENCE).toContain("lower wins");
    expect(AUTHORITY_PRECEDENCE).toContain("ANPP");
    expect(AUTHORITY_PRECEDENCE).toContain("Never let a level 3 or 4");
  });

  it("reports an overlap when sources of different authority cover the same section", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sourceId: "ANPP_RCP", sourceName: "ANPP" }),
      chunk("bdpm-dose", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBe("anpp-dose");
    expect(overlaps[0]?.preferredAuthorityLevel).toBe(1);
    expect(overlaps[0]?.authorityGap).toBe(2);
    expect(overlaps[0]?.medicineIds).toEqual(["MED031"]);
    expect(overlaps[0]?.sectionCodes).toEqual(["dosage"]);
    expect(overlaps[0]?.entries.map((entry) => entry.chunkId)).toEqual(["anpp-dose", "bdpm-dose"]);
  });

  it("matches a multi-medicine clinical chunk against a single-medicine leaflet", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sourceId: "ANPP_RCP", sourceName: "ANPP" }),
      chunk("dailymed-dose", ["MED031", "MED032", "MED033", "MED034"], 3, {
        sourceId: "DAILYMED",
        sourceName: "DailyMed",
      }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBe("anpp-dose");
    expect(overlaps[0]?.medicineIds).toEqual(["MED031", "MED032", "MED033", "MED034"]);
  });

  it("does not compare a register row with a leaflet on a clinical section", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sourceId: "ANPP_RCP", sourceName: "ANPP" }),
      chunk("msp-dose", ["MED031"], 1, { sourceId: "SANTE_MSP", sourceName: "Ministry" }),
    ]);

    expect(overlaps).toEqual([]);
  });

  it("ignores the catch-all section because it is not a shared claim", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-other", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        sectionCodes: ["other"],
      }),
      chunk("bdpm-other", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        sectionCodes: ["other"],
      }),
    ]);

    expect(overlaps).toEqual([]);
  });

  it("reports the numbers that diverge between the two passages", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        content: "La dose maximale est de 500 mg, 2 fois par jour.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        content: "La dose maximale est de 1000 mg, 3 fois par jour.",
      }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.numbersCompared).toBe(true);
    expect(overlaps[0]?.numericDivergence).toEqual(["1000 mg", "2 fois", "3 fois", "500 mg"]);
  });

  it("reports only the numbers that appear on one side", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        content: "La dose est de 500 mg ou 1 g.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        content: "La dose est de 500 mg ou 2 g.",
      }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.numericDivergence).toEqual(["1 g", "2 g"]);
  });

  it("reports no numeric divergence when the numbers agree", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        content: "500 mg deux fois par jour.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        content: "500 mg deux fois par jour.",
      }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.numbersCompared).toBe(true);
    expect(overlaps[0]?.numericDivergence).toEqual([]);
  });

  it("compares register lists without running the numeric heuristic", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("msp-register", ["MED031"], 1, {
        sourceId: "SANTE_MSP",
        sectionCodes: ["nomenclature_registered"],
        content: "**Doliprane 500 mg** · Liste: I · N° enregistrement: 123",
      }),
      chunk("pharmnet-register", ["MED031"], 4, {
        sourceId: "PHARMNET_CATALOG",
        sectionCodes: ["nomenclature_registered"],
        content: "**Doliprane 1000 mg** · Liste: I · N° enregistrement: 456",
      }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.claimScope).toBe("registration");
    expect(overlaps[0]?.preferredChunkId).toBe("msp-register");
    expect(overlaps[0]?.numbersCompared).toBe(false);
    expect(overlaps[0]?.numericDivergence).toEqual([]);
  });

  it("puts numeric divergences before wording-only comparisons", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-text", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        sectionCodes: ["warnings"],
      }),
      chunk("bdpm-text", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        sectionCodes: ["warnings"],
      }),
      chunk("anpp-dose", ["MED032"], 1, {
        sourceId: "ANPP_RCP",
        content: "500 mg par jour",
      }),
      chunk("bdpm-dose", ["MED032"], 3, {
        sourceId: "BDPM_FR",
        content: "1000 mg par jour",
      }),
    ]);

    expect(overlaps.map((overlap) => overlap.medicineIds[0])).toEqual(["MED032", "MED031"]);
  });

  it("matches packed chunks through any of their sections", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sectionCodes: ["dosage"] }),
      chunk("bdpm-packed", ["MED031"], 3, { sectionCodes: ["indications", "dosage"] }),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.sectionCodes).toEqual(["dosage", "indications"]);
  });

  it("merges groups with the same passages into one hint", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031", "MED032"], 1),
      chunk("bdpm-dose", ["MED031", "MED032"], 3),
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.medicineIds).toEqual(["MED031", "MED032"]);
  });

  it("reports a same-level overlap as a tie with no preferred chunk", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("bdpm-a", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
      chunk("dailymed-a", ["MED031"], 3, { sourceId: "DAILYMED", sourceName: "DailyMed" }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBeNull();
    expect(overlaps[0]?.sameLevelTie).toBe(true);
    expect(overlaps[0]?.tiedChunkIds).toEqual(["bdpm-a", "dailymed-a"]);
    expect(overlaps[0]?.preferredAuthorityLevel).toBe(3);
    expect(overlaps[0]?.authorityGap).toBe(0);
    expect(overlaps[0]?.entries.map((entry) => entry.chunkId)).toEqual(["bdpm-a", "dailymed-a"]);
  });

  it("still does not report two chunks of one source at one level", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("bdpm-a", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
      chunk("bdpm-b", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
    ]);
    expect(overlaps).toEqual([]);
  });

  it("keeps a unique lowest level preferred when higher levels tie above it", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("bdpm-a", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
      chunk("anpp-a", ["MED031"], 1, { sourceId: "ANPP_RCP", sourceName: "ANPP" }),
      chunk("dailymed-a", ["MED031"], 3, { sourceId: "DAILYMED", sourceName: "DailyMed" }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBe("anpp-a");
    expect(overlaps[0]?.sameLevelTie).toBe(false);
    expect(overlaps[0]?.tiedChunkIds).toEqual([]);
  });

  it("reports a tie at the lowest level even when a lower-precedence source is present", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("bdpm-a", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
      chunk("dailymed-a", ["MED031"], 3, { sourceId: "DAILYMED", sourceName: "DailyMed" }),
      chunk("secondary-a", ["MED031"], 4, { sourceId: "OTHER_CLINICAL", sourceName: "Other" }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBeNull();
    expect(overlaps[0]?.sameLevelTie).toBe(true);
    expect(overlaps[0]?.tiedChunkIds).toEqual(["bdpm-a", "dailymed-a"]);
    expect(overlaps[0]?.authorityGap).toBe(1);
  });

  it("counts same-level ties in the overlap report total and truncation", () => {
    const report = findAuthorityOverlapReport(
      [
        chunk("bdpm-a", ["MED031"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
        chunk("dailymed-a", ["MED031"], 3, { sourceId: "DAILYMED", sourceName: "DailyMed" }),
        chunk("anpp-b", ["MED032"], 1, { sourceId: "ANPP_RCP", sourceName: "ANPP" }),
        chunk("bdpm-b", ["MED032"], 3, { sourceId: "BDPM_FR", sourceName: "BDPM" }),
      ],
      { limit: 1 },
    );
    expect(report.total).toBe(2);
    expect(report.truncated).toBe(true);
    expect(report.overlaps).toHaveLength(1);
  });

  it("diverges 1 g against 500 mg in a same-level tie, in the passages' own units", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        sourceName: "BDPM",
        content: "La dose maximale est de 1 g par prise.",
      }),
      chunk("dailymed-dose", ["MED031"], 3, {
        sourceId: "DAILYMED",
        sourceName: "DailyMed",
        content: "The maximum dose is 500 mg per administration.",
      }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBeNull();
    expect(overlaps[0]?.sameLevelTie).toBe(true);
    expect(overlaps[0]?.numbersCompared).toBe(true);
    expect(overlaps[0]?.numericDivergence).toEqual(["1 g", "500 mg"]);
    expect(overlaps[0]?.conflictType).toBe("numeric");
  });

  it("treats 1 g and 1000 mg as agreement after unit normalisation", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        content: "La dose est de 1 g par prise.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        content: "La dose est de 1000 mg par prise.",
      }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.numbersCompared).toBe(true);
    expect(overlaps[0]?.numericDivergence).toEqual([]);
  });

  it("normalises millilitres and litres before comparing", () => {
    const agrees = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sourceId: "ANPP_RCP", content: "10 ml par prise." }),
      chunk("bdpm-dose", ["MED031"], 3, { sourceId: "BDPM_FR", content: "0,01 l par prise." }),
    ]);
    expect(agrees[0]?.numbersCompared).toBe(true);
    expect(agrees[0]?.numericDivergence).toEqual([]);

    const diverges = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sourceId: "ANPP_RCP", content: "1 l par jour." }),
      chunk("bdpm-dose", ["MED031"], 3, { sourceId: "BDPM_FR", content: "500 ml par jour." }),
    ]);
    expect(diverges[0]?.numericDivergence).toEqual(["1 l", "500 ml"]);
  });

  it("normalises micrograms and milligrams before comparing", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        content: "La dose est de 500 mcg par prise.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        content: "La dose est de 0,5 mg par prise.",
      }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.numbersCompared).toBe(true);
    expect(overlaps[0]?.numericDivergence).toEqual([]);
  });

  it("never compares numbers across incompatible units", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, { sourceId: "ANPP_RCP", content: "500 mg par prise." }),
      chunk("bdpm-dose", ["MED031"], 3, { sourceId: "BDPM_FR", content: "500 ml par prise." }),
    ]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.numericDivergence).toEqual([]);
  });

  it("does not report an overlap across different sections or medicines", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("a", ["MED031"], 1, { sectionCodes: ["dosage"] }),
      chunk("b", ["MED031"], 3, { sectionCodes: ["pregnancy"] }),
      chunk("c", ["MED032"], 3, { sectionCodes: ["dosage"] }),
    ]);
    expect(overlaps).toEqual([]);
  });

  it("ignores chunks with no medicine id", () => {
    const overlaps = findAuthorityOverlaps([chunk("a", [], 1), chunk("b", [], 3)]);
    expect(overlaps).toEqual([]);
  });

  it("orders the most authoritative conflict first and applies the documented default limit", () => {
    const inputs = Array.from({ length: 12 }, (_, index) => [
      chunk(`anpp-${index}`, [`MED${index}`], 1),
      chunk(`bdpm-${index}`, [`MED${index}`], 3),
    ]).flat();
    const overlaps = findAuthorityOverlaps(inputs);

    expect(overlaps).toHaveLength(AUTHORITY_OVERLAP_DEFAULT_LIMIT);
    expect(overlaps).toHaveLength(8);
    expect(overlaps.every((overlap) => overlap.preferredAuthorityLevel === 1)).toBe(true);
  });

  it("lets the caller set the overlap budget explicitly", () => {
    const inputs = Array.from({ length: 12 }, (_, index) => [
      chunk(`anpp-${index}`, [`MED${index}`], 1),
      chunk(`bdpm-${index}`, [`MED${index}`], 3),
    ]).flat();

    expect(findAuthorityOverlaps(inputs, { limit: 3 })).toHaveLength(3);
    expect(findAuthorityOverlaps(inputs, { limit: 0 })).toEqual([]);
  });

  it("returns every overlap when the caller opts out of the limit", () => {
    const inputs = Array.from({ length: 12 }, (_, index) => [
      chunk(`anpp-${index}`, [`MED${index}`], 1),
      chunk(`bdpm-${index}`, [`MED${index}`], 3),
    ]).flat();
    const overlaps = findAuthorityOverlaps(inputs, { limit: null });

    expect(overlaps).toHaveLength(12);
    expect(new Set(overlaps.map((overlap) => overlap.preferredChunkId)).size).toBe(12);
  });
});

describe("authority overlap budgets", () => {
  function twelvePairs() {
    return Array.from({ length: 12 }, (_, index) => [
      chunk(`anpp-${index}`, [`MED${index}`], 1),
      chunk(`bdpm-${index}`, [`MED${index}`], 3),
    ]).flat();
  }

  it("makes the default truncation observable", () => {
    const report = findAuthorityOverlapReport(twelvePairs());

    expect(report.limit).toBe(AUTHORITY_OVERLAP_DEFAULT_LIMIT);
    expect(report.overlaps).toHaveLength(8);
    expect(report.total).toBe(12);
    expect(report.truncated).toBe(true);
  });

  it("reports no truncation when every group fits", () => {
    const unbounded = findAuthorityOverlapReport(twelvePairs(), { limit: null });
    const exact = findAuthorityOverlapReport(twelvePairs(), { limit: 12 });

    expect(unbounded).toMatchObject({ limit: null, total: 12, truncated: false });
    expect(unbounded.overlaps).toHaveLength(12);
    expect(exact).toMatchObject({ limit: 12, total: 12, truncated: false });
  });

  it("normalises fractional, negative, non-finite and absent budgets", () => {
    expect(resolveAuthorityOverlapLimit(undefined)).toBe(AUTHORITY_OVERLAP_DEFAULT_LIMIT);
    expect(resolveAuthorityOverlapLimit(null)).toBeNull();
    expect(resolveAuthorityOverlapLimit(Number.POSITIVE_INFINITY)).toBeNull();
    expect(resolveAuthorityOverlapLimit(Number.NaN)).toBe(AUTHORITY_OVERLAP_DEFAULT_LIMIT);
    expect(resolveAuthorityOverlapLimit(-5)).toBe(0);
    expect(resolveAuthorityOverlapLimit(2.9)).toBe(2);
  });

  it("applies the edge budgets to the returned groups", () => {
    expect(findAuthorityOverlapReport(twelvePairs(), { limit: Number.NaN }).overlaps).toHaveLength(
      8,
    );
    expect(
      findAuthorityOverlapReport(twelvePairs(), { limit: Number.POSITIVE_INFINITY }).overlaps,
    ).toHaveLength(12);
    expect(findAuthorityOverlapReport(twelvePairs(), { limit: -1 }).overlaps).toEqual([]);
    expect(findAuthorityOverlapReport(twelvePairs(), { limit: 2.9 }).overlaps).toHaveLength(2);
  });
});

describe("conflict classification", () => {
  it("classifies a measured number difference as numeric", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        sourceId: "ANPP_RCP",
        sourceName: "ANPP",
        content: "La dose est de 500 mg par prise.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        sourceId: "BDPM_FR",
        sourceName: "BDPM",
        content: "La dose est de 1000 mg par prise.",
      }),
    ]);

    expect(overlaps[0]?.conflictType).toBe("numeric");
  });

  it("classifies near-identical passages as complementary, not a contradiction", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        content: "Chez l'adulte, la dose est de 500 mg par jour.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        content: "La dose est de 500 mg par jour chez l'adulte.",
      }),
    ]);

    expect(overlaps[0]?.conflictType).toBe("complementary");
  });

  it("classifies two different recommendations as opinion", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        content: "Chez l'adulte, le traitement de première intention est l'amoxicilline.",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        content: "La doxycycline est préférée lorsque la pénicilline est contre-indiquée.",
      }),
    ]);

    expect(overlaps[0]?.conflictType).toBe("opinion");
  });

  it("classifies an older preferred source against a newer one as freshness", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        content: "Éviter l'association avec les anticoagulants.",
        publicationDate: "2015-03-01",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        content: "Association possible sous surveillance rapprochée.",
        publicationDate: "2023-09-12",
      }),
    ]);

    expect(overlaps[0]?.conflictType).toBe("freshness");
  });

  it("falls back to authority when nothing measured separates the passages", () => {
    const overlaps = findAuthorityOverlaps([
      chunk("anpp-dose", ["MED031"], 1, {
        content: "Éviter l'association avec les anticoagulants.",
        publicationDate: "2024-01-01",
      }),
      chunk("bdpm-dose", ["MED031"], 3, {
        content: "Association possible sous surveillance rapprochée.",
        publicationDate: "2023-09-12",
      }),
    ]);

    expect(overlaps[0]?.conflictType).toBe("authority");
  });

  it("never classifies without at least two passages", () => {
    expect(
      findAuthorityOverlaps([
        chunk("anpp-dose", ["MED031"], 1, { content: "La dose est de 500 mg." }),
      ]),
    ).toEqual([]);
  });
});
