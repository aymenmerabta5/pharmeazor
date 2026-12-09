import { describe, expect, it } from "bun:test";

import {
  damerauLevenshtein,
  detectDosageForm,
  findEquivalentProducts,
  groupEquivalentProducts,
  parseNameQuery,
  resolveMedicineName,
  substanceKey,
  substanceKeys,
  type NameIndexEntry,
} from "@repo/modules/retrieval";

const P_DOLI_100 = "product:doliprane-100";
const P_DOLI_500 = "product:doliprane-500";
const P_DOLI_SUPPO = "product:doliprane-100-suppo";
const P_DOLICRANE = "product:dolicrane-500";
const P_AMOX_SALT = "product:amox-salt";
const P_AMOX_BASE = "product:amox-base";
const S_PARACETAMOL = "substance:PARACETAMOL";
const S_AMOX = "substance:AMOXICILLINE";
const S_PERIN_A = "substance:PERINDOPRIL ARGININE";
const S_PERIN_B = "substance:PERINDOPRIL ARGININE (PERINDOPRIL)";
const C_PARACETAMOL = "class:N02BE01";
const D_MED001 = "med:MED001";
const O_SAIDAL = "org:saidal";

const ENTRIES: readonly NameIndexEntry[] = [
  {
    id: P_DOLI_100,
    kind: "product",
    label: "DOLIPRANE",
    aliases: ["DOLIPRANE", "201/03 B 007/00/24"],
    dosage: "100MG",
    form: "COMPRIME PELLICULE",
    substances: ["PARACETAMOL"],
  },
  {
    id: P_DOLI_500,
    kind: "product",
    label: "DOLIPRANE",
    aliases: ["DOLIPRANE"],
    dosage: "500MG",
    form: "COMPRIME PELLICULE",
    substances: ["PARACETAMOL"],
  },
  {
    id: P_DOLI_SUPPO,
    kind: "product",
    label: "DOLIPRANE",
    aliases: ["DOLIPRANE"],
    dosage: "100MG",
    form: "SUPPOSITOIRE",
    substances: ["PARACETAMOL"],
  },
  {
    id: P_DOLICRANE,
    kind: "product",
    label: "DOLICRANE",
    aliases: ["DOLICRANE"],
    dosage: "500MG",
    form: "COMPRIME",
    substances: ["PARACETAMOL"],
  },
  {
    id: P_AMOX_SALT,
    kind: "product",
    label: "AMOXYPEN",
    aliases: ["AMOXYPEN"],
    dosage: "500MG",
    form: "GELULE",
    substances: ["AMOXICILLINE TRIHYDRATE EXPRIME EN AMOXICILLINE"],
  },
  {
    id: P_AMOX_BASE,
    kind: "product",
    label: "CLAMOXYL",
    aliases: ["CLAMOXYL"],
    dosage: "500MG",
    form: "GELULE",
    substances: ["AMOXICILLINE SODIQUE"],
  },
  {
    id: S_PARACETAMOL,
    kind: "substance",
    label: "PARACETAMOL",
    aliases: ["PARACETAMOL"],
  },
  {
    id: S_AMOX,
    kind: "substance",
    label: "AMOXICILLINE",
    aliases: ["AMOXICILLINE"],
  },
  {
    id: S_PERIN_A,
    kind: "substance",
    label: "PERINDOPRIL ARGININE",
    aliases: ["PERINDOPRIL ARGININE"],
  },
  {
    id: S_PERIN_B,
    kind: "substance",
    label: "PERINDOPRIL ARGININE (PERINDOPRIL)",
    aliases: ["PERINDOPRIL ARGININE (PERINDOPRIL)"],
  },
  {
    id: C_PARACETAMOL,
    kind: "class",
    label: "N02BE01",
    aliases: ["N02BE01", "Antalgiques"],
  },
  {
    id: D_MED001,
    kind: "dossier",
    label: "paracétamol",
    aliases: ["paracétamol", "MED001"],
  },
  {
    id: O_SAIDAL,
    kind: "organization",
    label: "SAIDAL",
    aliases: ["SAIDAL"],
  },
];

describe("name parsing", () => {
  it("splits a brand, a strength and a form", () => {
    const parsed = parseNameQuery("DOLIPRANE 100MG comprimé pelliculé");
    expect(parsed.name).toBe("doliprane");
    expect(parsed.strength).toBe("100MG");
    expect(parsed.formKey).toBe("comprime_pellicule");
  });

  it("keeps a bare number that is part of a brand", () => {
    const parsed = parseNameQuery("XYDOL 400");
    expect(parsed.name).toBe("XYDOL 400");
    expect(parsed.strength).toBeNull();
  });

  it("recognises an ATC code and a registration number", () => {
    expect(parseNameQuery("N02BE01").atcCode).toBe("N02BE01");
    expect(parseNameQuery("201/03 B 007/00/24").registration).not.toBeNull();
  });

  it("detects only known forms", () => {
    expect(detectDosageForm("COMPRIME PELLICULE SECABLE")?.key).toBe("comprime_pellicule_secable");
    expect(detectDosageForm("DOLIPRANE")).toBeNull();
  });
});

describe("substance normalisation", () => {
  it("removes a salt and an EXPRIME EN explanation", () => {
    expect(substanceKey("AMOXICILLINE TRIHYDRATE EXPRIME EN AMOXICILLINE")).toBe("amoxicilline");
    expect(substanceKey("AMOXICILLINE SODIQUE")).toBe("amoxicilline");
    expect(substanceKey("AMLODIPINE BESILATE EXPRIME EN AMLODIPINE")).toBe("amlodipine");
  });

  it("splits and sorts a combination", () => {
    expect(substanceKeys("IRBESARTAN/AMLODIPINE")).toEqual(["amlodipine", "irbesartan"]);
    expect(substanceKeys(["AMLODIPINE", "IRBESARTAN"])).toEqual(["amlodipine", "irbesartan"]);
  });

  it("folds the two register spellings of clavulanate", () => {
    expect(substanceKeys("AMOXICILLINE/CLAVULANATE")).toEqual(
      substanceKeys("AMOXICILLINE/ACIDE CLAVULANIQUE"),
    );
    expect(substanceKeys("AMOXICILLINE TRIHYDRATE E")).toEqual(["amoxicilline"]);
  });
});

describe("name resolution", () => {
  it("resolves a brand and strength to one presentation", () => {
    const result = resolveMedicineName("doliprane 100mg comprimé pelliculé", ENTRIES);
    expect(result.verdict).toBe("resolved");
    expect(result.candidates.map((entry) => entry.id)).toEqual([P_DOLI_100]);
    expect(result.candidates[0]?.matchBasis).toBe("brand_key");
  });

  it("uses the form to disambiguate the same brand and strength", () => {
    const result = resolveMedicineName("DOLIPRANE 100MG suppositoire", ENTRIES);
    expect(result.candidates.map((entry) => entry.id)).toEqual([P_DOLI_SUPPO]);
  });

  it("returns every presentation when the form is absent", () => {
    const result = resolveMedicineName("DOLIPRANE 100MG", ENTRIES);
    expect(result.verdict).toBe("ambiguous");
    expect(result.candidates.map((entry) => entry.id)).toEqual([P_DOLI_100, P_DOLI_SUPPO]);
  });

  it("returns every presentation when the strength and form are absent", () => {
    const result = resolveMedicineName("DOLIPRANE", ENTRIES);
    expect(result.verdict).toBe("ambiguous");
    expect(result.candidates.map((entry) => entry.id)).toEqual([
      P_DOLI_100,
      P_DOLI_SUPPO,
      P_DOLI_500,
    ]);
  });

  it("folds case, accents, punctuation and spacing without substring matching", () => {
    expect(resolveMedicineName("  DoLiPrAnE  ", ENTRIES).candidates).toHaveLength(3);
    expect(resolveMedicineName("DOLI PRANE", ENTRIES).candidates).toHaveLength(3);
    expect(resolveMedicineName("PRANE", ENTRIES).verdict).toBe("not_found");
  });

  it("keeps a close but distinct brand distinct", () => {
    const result = resolveMedicineName("DOLICRANE 500MG", ENTRIES);
    expect(result.candidates.map((entry) => entry.id)).toEqual([P_DOLICRANE]);
    expect(result.candidates.some((entry) => entry.id === P_DOLI_500)).toBe(false);
  });

  it("returns every spelling sibling of an exact substance label", () => {
    const result = resolveMedicineName("périndopril arginine", ENTRIES);
    expect(result.verdict).toBe("ambiguous");
    expect(result.candidates.map((entry) => entry.id).sort()).toEqual(
      [S_PERIN_A, S_PERIN_B].sort(),
    );
    expect(result.candidates.every((entry) => entry.matchBasis === "exact_label")).toBe(true);
  });

  it("resolves a registration number before the generic alias stage", () => {
    const result = resolveMedicineName("201/03 B 007/00/24", ENTRIES);
    expect(result.candidates.map((entry) => entry.id)).toEqual([P_DOLI_100]);
    expect(result.candidates[0]?.matchBasis).toBe("registration");
  });

  it("resolves an ATC code to a class", () => {
    const result = resolveMedicineName("N02BE01", ENTRIES);
    expect(result.verdict).toBe("resolved");
    expect(result.candidates.map((entry) => entry.id)).toEqual([C_PARACETAMOL]);
    expect(result.candidates[0]?.matchBasis).toBe("atc_code");
  });

  it("keeps a DCI ambiguous between its substance and its dossier", () => {
    const result = resolveMedicineName("paracétamol", ENTRIES);
    expect(result.verdict).toBe("ambiguous");
    expect(result.candidates.map((entry) => entry.id).sort()).toEqual(
      [D_MED001, S_PARACETAMOL].sort(),
    );
  });

  it("matches a salt description to the base substance", () => {
    const result = resolveMedicineName("amoxicilline trihydrate", ENTRIES);
    expect(result.candidates.map((entry) => entry.id)).toEqual([S_AMOX]);
    expect(result.candidates[0]?.matchBasis).toBe("ingredient_key");
  });

  it("matches an organisation after a legal suffix", () => {
    const result = resolveMedicineName("SAIDAL SPA", ENTRIES);
    expect(result.candidates.map((entry) => entry.id)).toEqual([O_SAIDAL]);
  });

  it("resolves a one-edit typo and reports the distance", () => {
    const result = resolveMedicineName("DOLIPRAN", ENTRIES, { maxEditDistance: 2 });
    expect(result.verdict).toBe("ambiguous");
    expect(result.candidates.map((entry) => entry.id)).toEqual([
      P_DOLI_100,
      P_DOLI_SUPPO,
      P_DOLI_500,
    ]);
    expect(result.candidates[0]?.matchBasis).toBe("fuzzy");
    expect(result.candidates[0]?.editDistance).toBe(1);
  });

  it("flags a tie between two close names instead of guessing", () => {
    const result = resolveMedicineName("DOLIZRANE", ENTRIES, { maxEditDistance: 2 });
    expect(result.verdict).toBe("ambiguous");
    const ids = result.candidates.map((entry) => entry.id);
    expect(ids).toContain(P_DOLICRANE);
    expect(ids).toContain(P_DOLI_500);
    expect(result.candidates.every((entry) => entry.matchBasis === "fuzzy")).toBe(true);
    expect(result.candidates.every((entry) => entry.editDistance === 1)).toBe(true);
  });

  it("never fuzzy-matches a short query", () => {
    expect(resolveMedicineName("ABC", ENTRIES).verdict).toBe("not_found");
  });

  it("respects a kind restriction", () => {
    const result = resolveMedicineName("paracétamol", ENTRIES, { kinds: ["substance"] });
    expect(result.candidates.map((entry) => entry.id)).toEqual([S_PARACETAMOL]);
  });

  it("keeps a further fuzzy rival as a near match without changing the verdict", () => {
    const result = resolveMedicineName("DOLIPRAN", ENTRIES, { maxEditDistance: 2 });
    expect(result.verdict).toBe("ambiguous");
    expect(result.candidates.every((entry) => entry.label === "DOLIPRANE")).toBe(true);
    expect(result.candidates[0]?.editDistance).toBe(1);
    const nearIds = result.nearMatches.map((entry) => entry.id);
    expect(nearIds).toContain(P_DOLICRANE);
    expect(result.nearMatches.every((entry) => entry.editDistance === 2)).toBe(true);
  });

  it("reports no near match when the query is exact", () => {
    expect(resolveMedicineName("DOLIPRANE", ENTRIES).nearMatches).toEqual([]);
  });

  it("reports truncation instead of dropping silently", () => {
    const result = resolveMedicineName("DOLIPRANE", ENTRIES, { limit: 2 });
    expect(result.truncated).toBe(true);
    expect(result.candidates).toHaveLength(2);
    expect(result.verdict).toBe("ambiguous");
  });
});

describe("equivalence", () => {
  it("groups products with the same base substance, dosage and form", () => {
    const group = findEquivalentProducts(P_AMOX_SALT, ENTRIES);
    expect(group?.productIds).toEqual([P_AMOX_BASE, P_AMOX_SALT].sort());
    expect(group?.substanceKeys).toEqual(["amoxicilline"]);
    expect(group?.strength).toBe("500MG");
  });

  it("does not treat a different dosage or form as equivalent", () => {
    const group = findEquivalentProducts(P_DOLI_100, ENTRIES);
    expect(group?.productIds).toEqual([P_DOLI_100]);
    expect(group?.productIds).not.toContain(P_DOLI_500);
    expect(group?.productIds).not.toContain(P_DOLI_SUPPO);
    expect(group?.productIds).not.toContain(P_DOLICRANE);
  });

  it("returns null for an unknown or non-product id", () => {
    expect(findEquivalentProducts("product:missing", ENTRIES)).toBeNull();
    expect(findEquivalentProducts(S_AMOX, ENTRIES)).toBeNull();
  });

  it("groups the whole index deterministically", () => {
    const groups = groupEquivalentProducts(ENTRIES);
    expect(groups.some((group) => group.productIds.length === 2)).toBe(true);
    expect(groups.map((group) => group.key)).toEqual(groups.map((group) => group.key).sort());
  });
});

describe("edit distance", () => {
  it("handles insertion, deletion, substitution and transposition", () => {
    expect(damerauLevenshtein("DOLIPRANE", "DOLIPRANE")).toBe(0);
    expect(damerauLevenshtein("DOLIPRANE", "DOLIPRAN")).toBe(1);
    expect(damerauLevenshtein("DOLIPRANE", "DOLIPRANA")).toBe(1);
    expect(damerauLevenshtein("DOLIPRANE", "DOLIPRAEN", 3)).toBe(1);
    expect(damerauLevenshtein("DOLIPRANE", "DOLICRANE")).toBe(1);
    expect(damerauLevenshtein("DOLIPRANE", "ZZZZZZZZ", 2)).toBe(3);
  });
});
