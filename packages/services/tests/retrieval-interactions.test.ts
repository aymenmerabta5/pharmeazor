import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const {
  INTERACTION_ABSENCE_NOTICE,
  INTERACTION_DISCLAIMER,
  InteractionError,
  createInteractionService,
  foldInteractionText,
  normalizeInteractionRequest,
} = retrieval;

type InteractionEntry = retrieval.InteractionEntry;
type InteractionPort = retrieval.InteractionPort;

function entry(overrides: Partial<InteractionEntry> = {}): InteractionEntry {
  return {
    pairKey: "ANTIVITAMINES K|PARACETAMOL",
    a: "ANTIVITAMINES K",
    b: "PARACETAMOL",
    severity: "precaution_emploi",
    severityRank: 3,
    severityLabels: ["Précaution d'emploi"],
    riskText: "Contrôle plus fréquent de l'INR.",
    sourcePages: [29],
    sourceId: "ANSM_THESAURUS",
    sourceUrl: "https://ansm.sante.fr/thesaurus.pdf",
    edition: "2023-09",
    medicineIds: ["MED001"],
    ...overrides,
  };
}

function port(entries: readonly InteractionEntry[]): InteractionPort & {
  readonly calls: { aNorm: string; bNorm: string | null; limit: number }[];
} {
  const calls: { aNorm: string; bNorm: string | null; limit: number }[] = [];
  return {
    calls,
    async lookupInteractions(input) {
      calls.push({ aNorm: input.aNorm, bNorm: input.bNorm, limit: input.limit });
      return { entries, total: entries.length, truncated: false };
    },
  };
}

describe("interaction lookup policy", () => {
  it("folds accents, case and whitespace into the lookup key", () => {
    expect(foldInteractionText("  antivitamines  K ")).toBe("ANTIVITAMINES K");
    expect(foldInteractionText("Paracétamol")).toBe("PARACETAMOL");
    expect(normalizeInteractionRequest({ a: "paracétamol", b: "warfarine" })).toEqual({
      aNorm: "PARACETAMOL",
      bNorm: "WARFARINE",
      limit: 10,
    });
  });

  it("rejects a missing, too short or identical pair", () => {
    expect(() => normalizeInteractionRequest({ a: "a" })).toThrow(InteractionError);
    expect(() => normalizeInteractionRequest({ a: "warfarine", b: "WARFARINE" })).toThrow(
      /two different medicines/,
    );
    expect(() => normalizeInteractionRequest({ a: "warfarine", limit: 0 })).toThrow(/limit/);
  });

  it("returns the level, source and the foreign-source disclaimer", async () => {
    const service = createInteractionService({ interactions: port([entry()]) });
    const result = await service.lookup({ a: "warfarine", b: "paracétamol" });
    expect(result.interactions).toHaveLength(1);
    expect(result.interactions[0]?.severityRank).toBe(3);
    expect(result.interactions[0]?.sourcePages).toEqual([29]);
    expect(result.disclaimer).toBe(INTERACTION_DISCLAIMER);
    expect(result.noListedInteraction).toBe(false);
  });

  it("never turns an empty result into reassurance", async () => {
    const service = createInteractionService({ interactions: port([]) });
    const result = await service.lookup({ a: "warfarine", b: "paracétamol" });
    expect(result.interactions).toEqual([]);
    expect(result.noListedInteraction).toBe(true);
    expect(result.absenceNotice).toBe(INTERACTION_ABSENCE_NOTICE);
    expect(result.absenceNotice).toContain("not evidence");
    expect(result.absenceNotice).toContain("Never present 'not listed' as 'no risk'");
  });

  it("reports an unavailable table instead of answering from memory", async () => {
    const service = createInteractionService({
      interactions: {
        async lookupInteractions() {
          throw new Error("connection refused");
        },
      },
    });
    await expect(service.lookup({ a: "warfarine", b: "paracétamol" })).rejects.toMatchObject({
      code: "INTERACTION_UNAVAILABLE",
    });
  });

  it("passes a one-sided lookup through with the page limit", async () => {
    const fake = port([entry()]);
    const service = createInteractionService({ interactions: fake });
    await service.lookup({ a: "warfarine", limit: 5 });
    expect(fake.calls).toEqual([{ aNorm: "WARFARINE", bNorm: null, limit: 5 }]);
  });
});
