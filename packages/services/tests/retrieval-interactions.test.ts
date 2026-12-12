import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const {
  INTERACTION_ABSENCE_NOTICE,
  INTERACTION_DISCLAIMER,
  InteractionError,
  assessSmpcInteractionPassages,
  classifySmpcInteractionStance,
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

describe("SmPC interaction stance classifier", () => {
  const pair = { a: "warfarine", b: "paracétamol" };

  it("reads contre-indiqué and ne pas associer as rank 1", () => {
    const contraindicated = classifySmpcInteractionStance(
      "L'association de la warfarine et du paracétamol est contre-indiquée.",
      pair,
    );
    expect(contraindicated.stance).toBe("contraindicated");
    expect(contraindicated.rank).toBe(1);
    expect(contraindicated.matchedKeywords).toContain("contre-indique");
    expect(contraindicated.basis).toBe("pair_sentence");

    const doNotAssociate = classifySmpcInteractionStance(
      "Il ne faut pas associer la warfarine au paracétamol.",
      pair,
    );
    expect(doNotAssociate.rank).toBe(1);
  });

  it("reads déconseillé and éviter as rank 2", () => {
    const discouraged = classifySmpcInteractionStance(
      "L'association warfarine + paracétamol est déconseillée.",
      pair,
    );
    expect(discouraged.stance).toBe("discouraged");
    expect(discouraged.rank).toBe(2);

    const avoid = classifySmpcInteractionStance(
      "Éviter l'administration concomitante de warfarine et de paracétamol.",
      pair,
    );
    expect(avoid.rank).toBe(2);
    expect(avoid.matchedKeywords).toContain("eviter");
  });

  it("reads précaution, surveillance and ajuster as rank 3", () => {
    const caution = classifySmpcInteractionStance(
      "Précaution d'emploi : surveillance rapprochée en cas d'association warfarine et paracétamol.",
      pair,
    );
    expect(caution.stance).toBe("precaution");
    expect(caution.rank).toBe(3);
    expect(caution.matchedKeywords).toContain("precaution");
    expect(caution.matchedKeywords).toContain("surveillance");

    const adjust = classifySmpcInteractionStance(
      "Si la warfarine est associée au paracétamol, ajuster la posologie.",
      pair,
    );
    expect(adjust.rank).toBe(3);
  });

  it("reads a bare pair mention in §4.5 as rank 4 and no pair mention as none", () => {
    const mention = classifySmpcInteractionStance(
      "Une interaction entre la warfarine et le paracétamol a été rapportée.",
      pair,
    );
    expect(mention.stance).toBe("mention");
    expect(mention.rank).toBe(4);
    expect(mention.pairMentioned).toBe(true);

    const absent = classifySmpcInteractionStance(
      "L'association de la warfarine et de l'aspirine est contre-indiquée.",
      pair,
    );
    expect(absent.stance).toBe("none");
    expect(absent.rank).toBeNull();
    expect(absent.pairMentioned).toBe(false);
  });

  it("does not let a keyword for another pair classify this pair", () => {
    const assessment = classifySmpcInteractionStance(
      "L'association warfarine-aspirine est contre-indiquée. " +
        "Le paracétamol peut être associé à la warfarine sous surveillance.",
      pair,
    );
    expect(assessment.rank).toBe(3);
    expect(assessment.stance).toBe("precaution");
    expect(assessment.basis).toBe("pair_sentence");
  });

  it("does not let another pair's keyword classify this pair when no sentence names both", () => {
    const assessment = classifySmpcInteractionStance(
      "La warfarine est un anticoagulant oral. Le paracétamol est un antalgique. " +
        "L'association aspirine-clopidogrel est contre-indiquée.",
      pair,
    );
    expect(assessment.stance).toBe("mention");
    expect(assessment.rank).toBe(4);
    expect(assessment.basis).toBe("pair_passage");
    expect(assessment.pairMentioned).toBe(true);
    expect(assessment.matchedKeywords).toEqual([]);
  });

  it("still classifies a precaution sentence naming one pair term under a drug heading", () => {
    const assessment = classifySmpcInteractionStance(
      "Warfarine. Précaution d'emploi : surveillance rapprochée en cas d'association au paracétamol.",
      pair,
    );
    expect(assessment.stance).toBe("precaution");
    expect(assessment.rank).toBe(3);
    expect(assessment.basis).toBe("pair_passage");
    expect(assessment.matchedKeywords).toContain("precaution");
    expect(assessment.matchedKeywords).toContain("surveillance");
  });

  it("does not read a negated contre-indiqué as contraindicated", () => {
    const assessment = classifySmpcInteractionStance(
      "L'association de la warfarine et du paracétamol n'est pas contre-indiquée.",
      pair,
    );
    expect(assessment.rank).toBe(4);
    expect(assessment.stance).toBe("mention");
  });
});

describe("SmPC versus Thesaurus agreement", () => {
  function passage(content: string) {
    return { chunkId: "chunk-1", sourceId: "ANPP_RCP", sourceName: "ANPP", content };
  }

  it("flags disagreement when the SmPC stance differs from the Thesaurus rank", () => {
    const result = assessSmpcInteractionPassages({
      passages: [passage("L'association warfarine + paracétamol est déconseillée chez l'adulte.")],
      a: "warfarine",
      b: "paracétamol",
      thesaurusRank: 3,
      checked: true,
    });
    expect(result.smpcChecked).toBe(true);
    expect(result.smpcStance).toBe("discouraged");
    expect(result.smpcRank).toBe(2);
    expect(result.thesaurusRank).toBe(3);
    expect(result.smpcDisagreesWithThesaurus).toBe(true);
    expect(result.passages[0]?.chunkId).toBe("chunk-1");
  });

  it("reports agreement when both sources state the same rank", () => {
    const result = assessSmpcInteractionPassages({
      passages: [passage("Précaution d'emploi et surveillance : warfarine et paracétamol.")],
      a: "warfarine",
      b: "paracétamol",
      thesaurusRank: 3,
      checked: true,
    });
    expect(result.smpcDisagreesWithThesaurus).toBe(false);
    expect(result.smpcRank).toBe(3);
  });

  it("flags disagreement when one side lists the pair and the other is silent", () => {
    const listedOnly = assessSmpcInteractionPassages({
      passages: [],
      a: "warfarine",
      b: "paracétamol",
      thesaurusRank: 2,
      checked: true,
    });
    expect(listedOnly.smpcStance).toBe("none");
    expect(listedOnly.smpcDisagreesWithThesaurus).toBe(true);
    expect(listedOnly.basis).toBe("corpus_searched_no_passages");

    const silentBoth = assessSmpcInteractionPassages({
      passages: [passage("La warfarine est un anticoagulant oral.")],
      a: "warfarine",
      b: "paracétamol",
      thesaurusRank: null,
      checked: true,
    });
    expect(silentBoth.smpcStance).toBe("none");
    expect(silentBoth.smpcDisagreesWithThesaurus).toBe(false);
  });

  it("never claims agreement when the corpus was not checked", () => {
    const failed = assessSmpcInteractionPassages({
      passages: [passage("L'association warfarine + paracétamol est déconseillée.")],
      a: "warfarine",
      b: "paracétamol",
      thesaurusRank: 2,
      checked: false,
    });
    expect(failed.smpcChecked).toBe(false);
    expect(failed.smpcStance).toBeNull();
    expect(failed.smpcRank).toBeNull();
    expect(failed.smpcDisagreesWithThesaurus).toBeNull();
    expect(failed.passages).toEqual([]);

    const oneSided = assessSmpcInteractionPassages({
      passages: [],
      a: "warfarine",
      b: null,
      thesaurusRank: null,
      checked: false,
    });
    expect(oneSided.smpcChecked).toBe(false);
    expect(oneSided.smpcDisagreesWithThesaurus).toBeNull();
    expect(oneSided.basis).toBe("no_second_medicine");
  });
});
