import { describe, expect, it } from "bun:test";

import { validateContextNote } from "../src/workers/retrieval/contextualize";

/**
 * A context note is indexed with the chunk, so its length, language, numbers
 * and provenance are retrieval correctness rules, not style preferences.
 */

const PROMPT_SHA = "a".repeat(64);

const DOCUMENT = `# DOLIPRANE 2.4 POUR CENT

## 4.8 Effets indésirables

Fréquence : 1 pour 10 000. La dose maximale est de 1,5 g par prise.
`;

const CHUNK = "Les effets indésirables les plus fréquents sont les nausées et les vomissements.";

const VALID_NOTE =
  "Rubrique 4.8 Effets indésirables du RCP de DOLIPRANE 2.4 POUR CENT, qui décrit les fréquences de survenue des effets indésirables rapportées pour cette spécialité.";

function validate(overrides: Partial<Parameters<typeof validateContextNote>[0]> = {}) {
  return validateContextNote({
    note: VALID_NOTE,
    documentMarkdown: DOCUMENT,
    chunkContent: CHUNK,
    language: "fr",
    rowLanguage: "fr",
    model: "opencode/deepseek-v4.1-flash-free",
    promptVersion: "context-note-v2.1",
    promptSha256: PROMPT_SHA,
    ...overrides,
  });
}

describe("context note validation", () => {
  it("accepts a grounded note with full provenance", () => {
    const result = validate();
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("accepts a decimal written with a comma or a dot", () => {
    const result = validate({
      note: "Rubrique 4.8 Effets indésirables du RCP de DOLIPRANE 2.4 POUR CENT, qui rappelle la dose maximale de 1.5 g par prise et les fréquences déclarées.",
    });
    expect(result.errors).toEqual([]);
  });

  it("rejects a number the document never states", () => {
    const result = validate({
      note: "Rubrique 4.8 Effets indésirables du RCP de DOLIPRANE 2.4 POUR CENT, qui décrit une dose de 500 mg et les fréquences de survenue rapportées.",
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('number "500" is absent from the document');
  });

  it("rejects a note over the character ceiling", () => {
    const result = validate({ note: `${VALID_NOTE} ${"complément ".repeat(30)}` });
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes("maximum 360"))).toBe(true);
  });

  it("rejects a note under the character floor", () => {
    const result = validate({ note: "Rubrique 4.8 du RCP." });
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes("minimum 100"))).toBe(true);
  });

  it("rejects Markdown and line breaks", () => {
    const result = validate({ note: `${VALID_NOTE}\n- second point` });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("note contains a newline or Markdown");
  });

  it("rejects a note that talks about the passage instead of the medicine", () => {
    const result = validate({
      note: "Ce passage du RCP de DOLIPRANE 2.4 POUR CENT décrit la rubrique 4.8 et les fréquences de survenue des effets indésirables rapportées.",
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('note contains banned phrase "ce passage"');
  });

  it("rejects a note that copies the chunk opening", () => {
    const result = validate({
      note: "Les effets indésirables les plus fréquents sont les nausées et les vomissements, comme indiqué dans la rubrique 4.8 du RCP de DOLIPRANE 2.4 POUR CENT.",
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("note copies the chunk opening");
  });

  it("requires model, prompt version and prompt hash provenance", () => {
    const result = validate({ model: null, promptVersion: "v1", promptSha256: "nope" });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("note has no model provenance");
    expect(result.errors).toContain(
      "note prompt_version v1 is not context-summary-v1 or context-note-v2.1",
    );
    expect(result.errors).toContain("note has no valid prompt_sha256");
  });

  it("accepts a long v1 summary over the v2 360-character ceiling", () => {
    // The shipped v1 summaries run to ~3,000 characters and measured
    // better than the short-note profile; the 360 cap is v2.1-only.
    const result = validate({
      promptVersion: "context-summary-v1",
      note: `${VALID_NOTE} ${"pour cette spécialité ".repeat(14)}`,
    });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("still rejects a v2.1 note over 360 characters", () => {
    const result = validate({
      promptVersion: "context-note-v2.1",
      note: `${VALID_NOTE} ${"pour cette spécialité ".repeat(14)}`,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes("maximum 360"))).toBe(true);
  });

  it("rejects a v1 summary over the sanity ceiling and under its floor", () => {
    const tooLong = validate({
      promptVersion: "context-summary-v1",
      note: `${VALID_NOTE} ${"complément ".repeat(400)}`,
    });
    expect(tooLong.ok).toBe(false);
    expect(tooLong.errors.some((error) => error.includes("maximum 4096"))).toBe(true);
    const tooShort = validate({
      promptVersion: "context-summary-v1",
      note: "Rubrique 4.8 du RCP.",
    });
    expect(tooShort.ok).toBe(false);
    expect(tooShort.errors.some((error) => error.includes("minimum 80"))).toBe(true);
  });

  it("rejects a language mismatch between the note row and the document", () => {
    const result = validate({ rowLanguage: "en" });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("note language en is not fr");
  });

  it("rejects a note written in the wrong script", () => {
    const result = validate({
      note: "Rubrique 4.8 Effets indésirables du RCP de DOLIPRANE 2.4 POUR CENT, qui décrit les fréquences de survenue des effets indésirables rapportées pour cette spécialité.",
      language: "ar",
      rowLanguage: "ar",
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("note script latin is not ar");
  });

  it("accepts an Arabic note against an Arabic document", () => {
    const result = validate({
      documentMarkdown: "# دواء تجريبي\n\n## 4.8 الآثار الجانبية\n\nالجرعة القصوى 1,5 غ.\n",
      chunkContent: "تتضمن الآثار الجانبية الشائعة الغثيان والقيء.",
      language: "ar",
      rowLanguage: "ar",
      note: "القسم 4.8 الآثار الجانبية من ملخص خصائص المنتج الخاص بالدواء، الذي يصف الآثار الجانبية الشائعة والجرعة القصوى المذكورة في الوثيقة الأصلية.",
    });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
