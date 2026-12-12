import { describe, expect, it } from "bun:test";

import {
  PRESCRIPTION_LIMITS,
  PRESCRIPTION_REVIEW_ABSENCE_NOTICE,
  PRESCRIPTION_REVIEW_DISCLAIMER,
} from "@repo/contracts";
import type { NameIndexEntry } from "@repo/modules/retrieval";
import {
  reviewPrescription,
  type PrescriptionInteractionEntry,
  type PrescriptionInteractionLookup,
  type PrescriptionInteractionService,
  type PrescriptionResolutionSource,
} from "@repo/modules/retrieval/prescription";

/**
 * Prescription review over fakes.
 *
 * No database and no model: register rows are a small index and the Thesaurus
 * is a lookup table. The tests pin the safety contract - every pair is
 * accounted for, ambiguity is never resolved by guessing, and an empty lookup
 * is never reported as clearance.
 */

const P_DOLI = "register:REG-DOLI|DOLIPRANE|500MG|COMPRIME";
const P_WARF = "register:REG-WARF|COUMADINE|5MG|COMPRIME";
const P_AMOX = "register:REG-AMOX|CLAMOXYL|1G|GELULE";
const P_MIXTE_A = "register:REG-MIX-A|MIXTE|100MG|COMPRIME";
const P_MIXTE_B = "register:REG-MIX-B|MIXTE|100MG|SUPPOSITOIRE";
const S_PARACETAMOL = "substance:PARACETAMOL";
const S_WARFARINE = "substance:WARFARINE";
const S_AMOXICILLINE = "substance:AMOXICILLINE";

const ENTRIES: readonly NameIndexEntry[] = [
  {
    id: P_DOLI,
    kind: "product",
    label: "DOLIPRANE",
    aliases: ["DOLIPRANE", "PARACETAMOL"],
    dosage: "500MG",
    form: "COMPRIME",
    substances: ["PARACETAMOL"],
  },
  {
    id: P_WARF,
    kind: "product",
    label: "COUMADINE",
    aliases: ["COUMADINE", "WARFARINE"],
    dosage: "5MG",
    form: "COMPRIME",
    substances: ["WARFARINE"],
  },
  {
    id: P_AMOX,
    kind: "product",
    label: "CLAMOXYL",
    aliases: ["CLAMOXYL", "AMOXICILLINE"],
    dosage: "1G",
    form: "GELULE",
    substances: ["AMOXICILLINE"],
  },
  {
    id: P_MIXTE_A,
    kind: "product",
    label: "MIXTE",
    aliases: ["MIXTE"],
    dosage: "100MG",
    form: "COMPRIME",
    substances: ["MIXTE"],
  },
  {
    id: P_MIXTE_B,
    kind: "product",
    label: "MIXTE",
    aliases: ["MIXTE"],
    dosage: "100MG",
    form: "SUPPOSITOIRE",
    substances: ["MIXTE"],
  },
  {
    id: S_PARACETAMOL,
    kind: "substance",
    label: "PARACETAMOL",
    aliases: ["PARACETAMOL"],
  },
  {
    id: S_WARFARINE,
    kind: "substance",
    label: "WARFARINE",
    aliases: ["WARFARINE"],
  },
  {
    id: S_AMOXICILLINE,
    kind: "substance",
    label: "AMOXICILLINE",
    aliases: ["AMOXICILLINE"],
  },
];

const THESAURUS_NAME: Readonly<Record<string, string>> = {
  [P_DOLI]: "PARACETAMOL",
  [P_WARF]: "WARFARINE",
  [P_AMOX]: "AMOXICILLINE",
  [P_MIXTE_A]: "MIXTE",
  [P_MIXTE_B]: "MIXTE",
  [S_PARACETAMOL]: "PARACETAMOL",
  [S_WARFARINE]: "WARFARINE",
  [S_AMOXICILLINE]: "AMOXICILLINE",
};

function resolutionSource(truncated = false): PrescriptionResolutionSource {
  return {
    entries: ENTRIES,
    truncated,
    thesaurusName: (candidate) => THESAURUS_NAME[candidate.id] ?? null,
    describe: (candidate) => {
      const entry = ENTRIES.find((value) => value.id === candidate.id);
      if (!entry || entry.kind !== "product") return null;
      return {
        registrationNumber: candidate.id.split("|")[0]?.split(":")[1] ?? undefined,
        dosage: entry.dosage ?? undefined,
        form: entry.form ?? undefined,
        registrationStatus: "registered",
        dci: entry.substances?.[0] ?? undefined,
      };
    },
  };
}

function interaction(
  overrides: Partial<PrescriptionInteractionEntry> = {},
): PrescriptionInteractionEntry {
  return {
    pairKey: "PARACETAMOL|WARFARINE",
    a: "PARACETAMOL",
    b: "WARFARINE",
    severity: "precaution_emploi",
    severityRank: 3,
    severityLabels: ["Précaution d'emploi"],
    riskText: "Risque hémorragique majoré: surveillance rapprochée de l'INR.",
    sourcePages: [29],
    sourceId: "ANSM_THESAURUS",
    sourceUrl: "https://ansm.sante.fr/thesaurus-septembre-2023.pdf",
    edition: "2023-09",
    medicineIds: ["MED001"],
    ...overrides,
  };
}

interface FakeInteractions extends PrescriptionInteractionService {
  readonly calls: PrescriptionInteractionLookup[];
}

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toUpperCase()
    .trim();
}

function interactions(
  table: Readonly<Record<string, readonly PrescriptionInteractionEntry[]>> = {},
  options: { readonly fail?: boolean } = {},
): FakeInteractions {
  const calls: PrescriptionInteractionLookup[] = [];
  return {
    calls,
    async lookup(request) {
      calls.push(request);
      if (options.fail) throw new Error("The interaction table is unavailable.");
      const key = [fold(request.a), fold(request.b ?? "")].sort().join("|");
      const entries = table[key] ?? [];
      return {
        a: request.a,
        b: request.b ?? null,
        interactions: entries,
        total: entries.length,
        truncated: false,
        noListedInteraction: entries.length === 0,
        disclaimer: PRESCRIPTION_REVIEW_DISCLAIMER,
        absenceNotice: PRESCRIPTION_REVIEW_ABSENCE_NOTICE,
      };
    },
  };
}

const THREE_MEDICINES = `Cabinet médical - Dr Martin
Ordonnance du 12/03/2026
Patient : F. D., 42 ans

- DOLIPRANE 500 mg, 1 comprimé 3x/jour
- WARFARINE 5 mg, 1 comprimé le soir
- AMOXICILLINE 1 g, 2x/jour
`;

describe("reviewPrescription", () => {
  it("resolves every line and checks every pair of a multi-medicine prescription", async () => {
    const thesaurus = interactions({
      "PARACETAMOL|WARFARINE": [interaction()],
    });

    const review = await reviewPrescription(THREE_MEDICINES, {
      resolve: () => resolutionSource(),
      interactions: thesaurus,
    });

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.mentions).toHaveLength(3);
    expect(review.resolutions.map((entry) => entry.verdict)).toEqual([
      "resolved",
      "resolved",
      "resolved",
    ]);
    expect(review.resolutions.map((entry) => entry.interactionName)).toEqual([
      "PARACETAMOL",
      "WARFARINE",
      "AMOXICILLINE",
    ]);
    expect(review.pairs).toHaveLength(3);
    expect(review.checkedPairs).toBe(3);
    expect(review.skippedPairs).toBe(0);
    expect(review.failedPairs).toBe(0);
    expect(thesaurus.calls).toHaveLength(3);

    expect(review.alerts).toHaveLength(1);
    expect(review.alerts[0]).toMatchObject({
      pairIndex: 0,
      a: 0,
      b: 1,
      severity: "precaution_emploi",
      severityRank: 3,
      severityLabels: ["Précaution d'emploi"],
      passage: "Risque hémorragique majoré: surveillance rapprochée de l'INR.",
      sourcePages: [29],
      sourceId: "ANSM_THESAURUS",
      edition: "2023-09",
    });
    expect(review.pairsWithoutListedInteraction).toBe(2);
    expect(review.absenceNotice).toBe(PRESCRIPTION_REVIEW_ABSENCE_NOTICE);
    expect(review.disclaimer).toBe(PRESCRIPTION_REVIEW_DISCLAIMER);
  });

  it("surfaces an ambiguous medicine with its candidates and checks no pair for it", async () => {
    const thesaurus = interactions();

    const review = await reviewPrescription("MIXTE 100 mg\nDOLIPRANE 500 mg\n", {
      resolve: () => resolutionSource(),
      interactions: thesaurus,
    });

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    const mixed = review.resolutions[0]!;
    expect(mixed.verdict).toBe("ambiguous");
    expect(mixed.interactionName).toBeNull();
    expect(mixed.candidates.map((candidate) => candidate.form).sort()).toEqual([
      "COMPRIME",
      "SUPPOSITOIRE",
    ]);
    expect(review.pairs).toHaveLength(1);
    expect(review.pairs[0]).toMatchObject({
      status: "skipped",
      skipReason: "ambiguous_medicine",
    });
    expect(thesaurus.calls).toHaveLength(0);
  });

  it("keeps an empty Thesaurus answer as an absence, never a clearance", async () => {
    const review = await reviewPrescription("DOLIPRANE 500 mg\nWARFARINE 5 mg\n", {
      resolve: () => resolutionSource(),
      interactions: interactions(),
    });

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.alerts).toEqual([]);
    expect(review.checkedPairs).toBe(1);
    expect(review.pairsWithoutListedInteraction).toBe(1);
    expect(review.pairs[0]?.noListedInteraction).toBe(true);
    expect(review.absenceNotice).toContain("not evidence that the combination is safe");
  });

  it("reports a failed lookup as unknown instead of an empty pair", async () => {
    const review = await reviewPrescription("DOLIPRANE 500 mg\nWARFARINE 5 mg\n", {
      resolve: () => resolutionSource(),
      interactions: interactions({}, { fail: true }),
    });

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.failedPairs).toBe(1);
    expect(review.pairs[0]).toMatchObject({
      status: "failed",
      noListedInteraction: false,
      error: "The interaction table is unavailable.",
    });
    expect(review.alerts).toEqual([]);
  });

  it("skips a repeated medicine and a repeated pair without a second lookup", async () => {
    const thesaurus = interactions();
    const review = await reviewPrescription(
      "DOLIPRANE 500 mg\nDOLIPRANE 500 mg\nWARFARINE 5 mg\n",
      { resolve: () => resolutionSource(), interactions: thesaurus },
    );

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.pairs.map((pair) => pair.skipReason)).toEqual([
      "same_medicine",
      null,
      "duplicate_pair",
    ]);
    expect(thesaurus.calls).toHaveLength(1);
  });

  it("carries truncation from the register page and refuses to check its pairs", async () => {
    const thesaurus = interactions();
    const review = await reviewPrescription("DOLIPRANE 500 mg\nWARFARINE 5 mg\n", {
      resolve: () => resolutionSource(true),
      interactions: thesaurus,
    });

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.truncated).toBe(true);
    expect(review.resolutions.every((entry) => entry.truncated)).toBe(true);
    expect(review.resolutions.every((entry) => entry.interactionName === null)).toBe(true);
    expect(review.pairs[0]).toMatchObject({
      status: "skipped",
      skipReason: "truncated_medicine",
    });
    expect(thesaurus.calls).toHaveLength(0);
  });

  it("caps the alert output and marks the truncation", async () => {
    const rows = (key: string) =>
      Array.from({ length: 25 }, (_, index) => interaction({ pairKey: `${key}|${index}` }));
    const thesaurus = interactions({
      "PARACETAMOL|WARFARINE": rows("PARACETAMOL|WARFARINE"),
      "AMOXICILLINE|PARACETAMOL": rows("AMOXICILLINE|PARACETAMOL"),
      "AMOXICILLINE|WARFARINE": rows("AMOXICILLINE|WARFARINE"),
    });

    const review = await reviewPrescription(THREE_MEDICINES, {
      resolve: () => resolutionSource(),
      interactions: thesaurus,
    });

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.alerts).toHaveLength(PRESCRIPTION_LIMITS.maxAlerts);
    expect(review.alertsTruncated).toBe(true);
    expect(review.truncated).toBe(true);
    expect(review.pairs.some((pair) => pair.truncated)).toBe(true);
  });

  it("never carries the full pasted line into the review result", async () => {
    const review = await reviewPrescription(
      "DOLIPRANE 500 mg, 1 comprimé 3x/jour - confidential trailing note\nWARFARINE 5 mg\n",
      { resolve: () => resolutionSource(), interactions: interactions() },
    );

    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.mentions[0]?.raw).toBe("1 comprimé 3x/jour");
    expect(JSON.stringify(review)).not.toContain("confidential trailing note");
  });

  it("rejects out-of-scope text without resolving or checking anything", async () => {
    let resolved = 0;
    const thesaurus = interactions();
    const review = await reviewPrescription("Patient : F. D., 42 ans\n", {
      resolve: () => {
        resolved += 1;
        return resolutionSource();
      },
      interactions: thesaurus,
    });

    expect(review.ok).toBe(false);
    if (review.ok) return;
    expect(review.issues.map((issue) => issue.code)).toEqual(["no_medicines"]);
    expect(resolved).toBe(0);
    expect(thesaurus.calls).toHaveLength(0);
  });
});
