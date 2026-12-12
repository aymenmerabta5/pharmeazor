import { describe, expect, it } from "bun:test";

import { PRESCRIPTION_LIMITS } from "@repo/contracts";
import { parsePrescription } from "@repo/modules/retrieval/prescription";

/**
 * Bounded prescription intake.
 *
 * The parser is line-based on purpose: it reads a pasted list, drops
 * letterhead and patient lines, keeps the administration instruction for
 * display, and refuses a text that exceeds the declared bounds.
 */

const FICTIONAL_PRESCRIPTION = `Cabinet médical - Dr Martin
Ordonnance du 12/03/2026
Patient : F. D., 42 ans

- DOLIPRANE 500 mg, 1 comprimé 3x/jour
2) WARFARINE 5 mg, 1 comprimé le soir
AMOXICILLINE 1 g 2x/jour
5 jours
`;

describe("parsePrescription", () => {
  it("reads medicine lines and ignores letterhead, patient and duration lines", () => {
    const parsed = parsePrescription(FICTIONAL_PRESCRIPTION);

    expect(parsed.ok).toBe(true);
    expect(parsed.issues).toEqual([]);
    expect(parsed.mentions.map((mention) => mention.name)).toEqual([
      "DOLIPRANE 500 mg",
      "WARFARINE 5 mg",
      "AMOXICILLINE 1 g",
    ]);
    expect(parsed.mentions.map((mention) => mention.line)).toEqual([5, 6, 7]);
    expect(parsed.mentions.map((mention) => mention.strength)).toEqual(["500MG", "5MG", "1G"]);
    expect(parsed.mentions.map((mention) => mention.dosage)).toEqual([
      "1 comprimé 3x/jour",
      "1 comprimé le soir",
      "2x/jour",
    ]);
    expect(parsed.mentions.map((mention) => mention.index)).toEqual([0, 1, 2]);
  });

  it("keeps a comma that belongs to the name instead of treating it as an instruction", () => {
    const parsed = parsePrescription("DOLIPRANE, 500 mg\n");

    expect(parsed.ok).toBe(true);
    expect(parsed.mentions[0]?.name).toBe("DOLIPRANE, 500 mg");
    expect(parsed.mentions[0]?.dosage).toBeNull();
  });

  it("does not mistake a medicine name for a header prefix", () => {
    const parsed = parsePrescription(`Dr. Martin
Dr Martin
Tel : 0555 00 00 00
Tel 0555 00 00 00
Nom : F. D.
Nom F. D.
Date 12/03/2026
Age 42 ans
TELMISARTAN 40 mg
DROTAVERINE 80 mg
NOMEGESTROL 5 mg
`);

    expect(parsed.ok).toBe(true);
    expect(parsed.mentions.map((mention) => mention.name)).toEqual([
      "TELMISARTAN 40 mg",
      "DROTAVERINE 80 mg",
      "NOMEGESTROL 5 mg",
    ]);
  });

  it("caps a medicine name at the register route bound", () => {
    const parsed = parsePrescription(`${"X".repeat(300)} 10 mg\n`);

    expect(parsed.ok).toBe(true);
    expect(parsed.mentions[0]?.name).toHaveLength(PRESCRIPTION_LIMITS.maxNameChars);
  });

  it("rejects more lines than the bound", () => {
    const text = [
      "DOLIPRANE 500 mg",
      ...Array.from({ length: PRESCRIPTION_LIMITS.maxLines }, () => ""),
    ].join("\n");
    const parsed = parsePrescription(text);

    expect(parsed.ok).toBe(false);
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ code: "too_many_lines", limit: PRESCRIPTION_LIMITS.maxLines }),
    );
  });

  it("rejects empty text", () => {
    const parsed = parsePrescription("   \n\n");

    expect(parsed.ok).toBe(false);
    expect(parsed.issues.map((issue) => issue.code)).toEqual(["empty"]);
    expect(parsed.mentions).toEqual([]);
  });

  it("rejects text with no medicine line", () => {
    const parsed = parsePrescription("Cabinet médical - Dr Martin\nPatient : F. D., 42 ans\n");

    expect(parsed.ok).toBe(false);
    expect(parsed.issues.map((issue) => issue.code)).toEqual(["no_medicines"]);
  });

  it("rejects text above the character bound", () => {
    const parsed = parsePrescription(
      `DOLIPRANE 500 mg\n${"x".repeat(PRESCRIPTION_LIMITS.maxTextChars)}`,
    );

    expect(parsed.ok).toBe(false);
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ code: "too_long", limit: PRESCRIPTION_LIMITS.maxTextChars }),
    );
  });

  it("never returns the full pasted line in a mention", () => {
    const parsed = parsePrescription(
      "DOLIPRANE 500 mg, 1 comprimé 3x/jour - confidential trailing note\n",
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.mentions[0]?.raw).toBe("1 comprimé 3x/jour");
    expect(parsed.mentions[0]?.dosage).toBe("1 comprimé 3x/jour");
    expect(JSON.stringify(parsed)).not.toContain("confidential trailing note");
  });

  it.each([
    ["email", "DOLIPRANE 500 mg patient@example.com"],
    ["phone-like digit run", "DOLIPRANE 500 mg 0555 00 00 00"],
    ["date", "DOLIPRANE 500 mg le 12/03/2026"],
  ])("rejects a medicine line carrying an apparent identifier (%s)", (_label, line) => {
    const parsed = parsePrescription(`${line}\nWARFARINE 5 mg\n`);

    expect(parsed.ok).toBe(false);
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ code: "identifier_in_line", limit: null }),
    );
    expect(parsed.mentions.map((mention) => mention.name)).toEqual(["WARFARINE 5 mg"]);
    expect(JSON.stringify(parsed)).not.toContain("patient@example.com");
    expect(JSON.stringify(parsed)).not.toContain("0555 00 00 00");
  });

  it("rejects a medicine line carrying an Arabic-Indic digit run as an identifier", () => {
    // ٠٥٥٥ ٠٠ ٠٠ ٠٠ — the ASCII phone-like run above, in Arabic-Indic digits.
    const arabicIndicRun = "٠٥٥٥ ٠٠ ٠٠ ٠٠";
    const parsed = parsePrescription(`DOLIPRANE 500 mg ${arabicIndicRun}\nWARFARINE 5 mg\n`);

    expect(parsed.ok).toBe(false);
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ code: "identifier_in_line", limit: null }),
    );
    expect(parsed.mentions.map((mention) => mention.name)).toEqual(["WARFARINE 5 mg"]);
    expect(JSON.stringify(parsed)).not.toContain(arabicIndicRun);
  });

  it("still drops header dates and phone lines without rejecting the review", () => {
    const parsed = parsePrescription(
      "Ordonnance du 12/03/2026\nTel : 0555 00 00 00\nDOLIPRANE 500 mg\n",
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.issues).toEqual([]);
    expect(parsed.mentions.map((mention) => mention.name)).toEqual(["DOLIPRANE 500 mg"]);
  });

  it("rejects more medicine lines than the review can check", () => {
    const text = Array.from(
      { length: PRESCRIPTION_LIMITS.maxMedicines + 1 },
      (_, index) => `MEDICAMENT ${index + 1} 10 mg`,
    ).join("\n");
    const parsed = parsePrescription(text);

    expect(parsed.ok).toBe(false);
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({
        code: "too_many_medicines",
        limit: PRESCRIPTION_LIMITS.maxMedicines,
      }),
    );
    expect(parsed.mentions).toHaveLength(PRESCRIPTION_LIMITS.maxMedicines + 1);
  });
});
