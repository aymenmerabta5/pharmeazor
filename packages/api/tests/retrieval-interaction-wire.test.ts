import { describe, expect, it } from "bun:test";
import { parseRetrievalInteractionResponse } from "@repo/contracts";
import type { InteractionLookupResult } from "@repo/services/retrieval";

import { toInteractionWireResponse } from "../src/retrieval/wire";

/**
 * The interaction wire carries two safety boundaries: the Thesaurus is a
 * foreign reference, and an absent interaction is not a clearance. Both are
 * rendered server-side, so these tests pin them to the payload.
 */

function result(overrides: Partial<InteractionLookupResult> = {}): InteractionLookupResult {
  return {
    a: "ANTIVITAMINES K",
    b: "PARACETAMOL",
    interactions: [
      {
        pairKey: "ANTIVITAMINES K|PARACETAMOL",
        a: "ANTIVITAMINES K",
        b: "PARACETAMOL",
        severity: "precaution_emploi",
        severityRank: 3,
        severityLabels: ["Précaution d'emploi"],
        riskText: "Contrôle plus fréquent de l'INR.",
        sourcePages: [29, 31],
        sourceId: "ANSM_THESAURUS",
        sourceUrl: "https://ansm.sante.fr/thesaurus.pdf",
        edition: "2023-09",
        medicineIds: ["MED001"],
      },
    ],
    total: 1,
    truncated: false,
    noListedInteraction: false,
    disclaimer:
      "ANSM Thesaurus of drug interactions (September 2023 edition): a foreign " +
      "institutional reference that supplements the Algerian SmPC and never replaces it.",
    absenceNotice:
      "The Thesaurus lists no interaction for this pair. That is not evidence that the " +
      "combination is safe.",
    ...overrides,
  };
}

describe("interaction wire", () => {
  it("round-trips a listed pair with its level and source", () => {
    const wire = toInteractionWireResponse(result());
    const parsed = parseRetrievalInteractionResponse(JSON.parse(JSON.stringify(wire)));
    expect(parsed.interactions).toHaveLength(1);
    expect(parsed.interactions[0]?.severity).toBe("precaution_emploi");
    expect(parsed.interactions[0]?.severityRank).toBe(3);
    expect(parsed.interactions[0]?.sourceId).toBe("ANSM_THESAURUS");
    expect(parsed.interactions[0]?.sourcePages).toEqual([29, 31]);
    expect(parsed.interactions[0]?.edition).toBe("2023-09");
    expect(parsed.disclaimer).toContain("foreign");
    expect(parsed.noListedInteraction).toBe(false);
  });

  it("keeps an empty result as a warning, never a clearance", () => {
    const parsed = parseRetrievalInteractionResponse(
      toInteractionWireResponse(result({ interactions: [], total: 0, noListedInteraction: true })),
    );
    expect(parsed.noListedInteraction).toBe(true);
    expect(parsed.absenceNotice).toContain("not evidence");
  });

  it("rejects a malformed row instead of defaulting it to safe", () => {
    expect(() =>
      parseRetrievalInteractionResponse({
        ok: true,
        a: "WARFARINE",
        interactions: [{ a: "WARFARINE" }],
      }),
    ).toThrow();
  });

  it("throws on an error envelope", () => {
    expect(() =>
      parseRetrievalInteractionResponse({
        ok: false,
        code: "INTERACTION_UNAVAILABLE",
        error: "The interaction table is unavailable.",
      }),
    ).toThrow(/INTERACTION_UNAVAILABLE/);
  });
});
