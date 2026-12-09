import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const { hasArabicScript, planQueryVariants } = retrieval;

describe("query variant planning", () => {
  it("leaves a Latin query untouched", () => {
    const plan = planQueryVariants("paracetamol dose maximale");
    expect(plan.variants).toHaveLength(1);
    expect(plan.applied).toBe(false);
    expect(plan.rerankQuery).toBe("paracetamol dose maximale");
  });

  it("expands an Arabic question into the corpus languages", () => {
    const plan = planQueryVariants("ما هي الجرعة اليومية القصوى للباراسيتامول؟");
    expect(plan.applied).toBe(true);
    expect(plan.variants.map((variant) => variant.id)).toEqual(["original", "expanded"]);
    expect(plan.variants[1]?.query).toContain("dose maximale quotidienne");
    expect(plan.variants[1]?.query).toContain("paracétamol");
    expect(plan.rerankQuery).toContain("ما هي");
    expect(plan.rerankQuery).toContain("dose maximale");
  });

  it("prefers the longest phrase so a specific term wins over a generic one", () => {
    const plan = planQueryVariants("ما هي موانع الاستعمال المطلقة؟");
    expect(plan.terms).toContain("contre-indication");
    expect(plan.terms).toContain("absolue");
  });

  it("does not invent an expansion when no domain term matches", () => {
    const plan = planQueryVariants("مرحبا");
    expect(plan.applied).toBe(false);
    expect(plan.variants).toHaveLength(1);
  });

  it("matches a drug name typed with a different alef form", () => {
    const plan = planQueryVariants("أيبوبروفين");
    expect(plan.applied).toBe(true);
    expect(plan.terms).toContain("ibuprofène");
    expect(plan.variants[0]?.query).toBe("أيبوبروفين");
  });

  it("matches a glossary term typed with ه instead of ة", () => {
    const plan = planQueryVariants("جرعه");
    expect(plan.applied).toBe(true);
    expect(plan.terms).toContain("posologie");
    expect(plan.variants[0]?.query).toBe("جرعه");
  });

  it("keeps matching the existing glossary spellings", () => {
    expect(planQueryVariants("دوليبران").terms).toContain("Doliprane");
    expect(planQueryVariants("الباراسيتامول").terms).toContain("paracétamol");
    expect(planQueryVariants("موانع الاستعمال المطلقة").terms).toContain("contre-indication");
  });

  it("detects Arabic script including presentation forms", () => {
    expect(hasArabicScript("جرعة")).toBe(true);
    expect(hasArabicScript("dose")).toBe(false);
  });
});
