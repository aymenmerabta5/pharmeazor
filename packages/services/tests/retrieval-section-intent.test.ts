import { describe, expect, it } from "bun:test";

import { retrieval } from "@repo/services";

const {
  applySectionIntent,
  detectSectionIntent,
  isRegisterChunk,
  isRegisterSection,
  isRegisterSections,
} = retrieval;

interface Item {
  id: string;
  sectionCodes: string[];
  documentType?: string;
}

function item(id: string, ...sectionCodes: string[]): Item {
  return { id, sectionCodes };
}

describe("section intent detection", () => {
  it("reads contre-indications as contraindications, never indications", () => {
    expect(detectSectionIntent("AUGMENTIN contre-indications")).toEqual({
      code: "contraindications",
      phrase: "contre-indications",
    });
    expect(
      detectSectionIntent("Quelles sont les contre-indications absolues de l'ibuprofène ?"),
    ).toEqual({ code: "contraindications", phrase: "contre-indications" });
  });

  it("detects the other explicit clinical sections", () => {
    expect(detectSectionIntent("posologie adulte de clarithromycine")?.code).toBe("dosage");
    expect(detectSectionIntent("interactions médicamenteuses de l'aspirine")?.code).toBe(
      "interactions",
    );
    expect(detectSectionIntent("effets indésirables de l'ibuprofène")?.code).toBe(
      "adverse_effects",
    );
    expect(detectSectionIntent("grossesse et allaitement")?.code).toBe("pregnancy");
    expect(detectSectionIntent("surdosage de paracétamol")?.code).toBe("overdose");
    expect(detectSectionIntent("mises en garde du célécoxib")?.code).toBe("warnings");
    expect(detectSectionIntent("indication principale de l'amlodipine")?.code).toBe("indications");
  });

  it("detects Arabic section vocabulary", () => {
    expect(detectSectionIntent("ما هي موانع الاستعمال المطلقة للإيبوبروفين؟")?.code).toBe(
      "contraindications",
    );
    expect(detectSectionIntent("ما هي الجرعة اليومية القصوى من الباراسيتامول؟")?.code).toBe(
      "dosage",
    );
  });

  it("stays silent for a brand-only query", () => {
    expect(detectSectionIntent("AUGMENTIN")).toBeNull();
    expect(detectSectionIntent("Doliprane 500 mg")).toBeNull();
  });

  it("does not demote the register for a register-scope question", () => {
    expect(
      detectSectionIntent(
        "La fiche Pharm'Net d'AMOCLAN peut-elle remplacer un RCP pour connaître la posologie ?",
      ),
    ).toBeNull();
    expect(
      detectSectionIntent(
        "Can an entry in the Pharm'Net register establish the dosing of a medicine?",
      ),
    ).toBeNull();
  });
});

describe("register section classification", () => {
  it("treats only nomenclature sections as register rows", () => {
    expect(isRegisterSection("nomenclature_registered")).toBe(true);
    expect(isRegisterSection("nomenclature_withdrawn")).toBe(true);
    expect(isRegisterSection("contraindications")).toBe(false);
    expect(isRegisterSection("other")).toBe(false);
  });

  it("does not call a packed clinical chunk a register row", () => {
    expect(isRegisterSections(["nomenclature_registered"])).toBe(true);
    expect(isRegisterSections(["indications", "contraindications"])).toBe(false);
    expect(isRegisterSections([])).toBe(false);
  });

  it("recognizes a nomenclature document filed under a non-register section", () => {
    expect(isRegisterChunk({ sectionCodes: ["other"], documentType: "nomenclature" })).toBe(true);
    expect(isRegisterChunk({ sectionCodes: ["contraindications"], documentType: "smpc" })).toBe(
      false,
    );
    expect(isRegisterChunk({ sectionCodes: ["other"], documentType: null })).toBe(false);
  });
});

describe("section intent ordering", () => {
  const items = [
    item("register-1", "nomenclature_registered"),
    item("clinical-indications", "indications"),
    item("register-2", "nomenclature_withdrawn"),
    item("clinical-contra", "contraindications"),
    item("packed-clinical", "indications", "contraindications"),
    item("other", "other"),
  ];

  it("moves register rows behind clinical passages and keeps both orders", () => {
    const ordering = applySectionIntent(
      items,
      { code: "contraindications", phrase: "contre-indications" },
      (entry) => entry,
    );

    expect(ordering.ordered.map((entry) => entry.id)).toEqual([
      "clinical-indications",
      "clinical-contra",
      "packed-clinical",
      "other",
      "register-1",
      "register-2",
    ]);
    expect(ordering.demoted).toBe(2);
  });

  it("changes nothing without an intent", () => {
    const ordering = applySectionIntent(items, null, (entry) => entry);

    expect(ordering.ordered).toEqual(items);
    expect(ordering.demoted).toBe(0);
  });

  it("changes nothing when every candidate is a register row", () => {
    const registers = [
      item("register-1", "nomenclature_registered"),
      item("register-2", "nomenclature_withdrawn"),
    ];
    const ordering = applySectionIntent(
      registers,
      { code: "dosage", phrase: "posologie" },
      (entry) => entry,
    );

    expect(ordering.ordered).toEqual(registers);
    expect(ordering.demoted).toBe(0);
  });
});
