/**
 * Landing section content: the sources, counter questions, and limits the
 * marketing screen names below its hero.
 *
 * The lists mirror `apps/web/src/features/home/model.ts` key for key, so the
 * phone page and the web page tell the same story in the same order; only
 * the layout adapts.
 */
import type { NamespaceTranslationKey } from "@/lib/i18n";
import type { BillingTier, PricingCopyKey } from "@/features/pricing/model";

export type HomeCopyKey = NamespaceTranslationKey<"home">;

export interface HomeSource {
  readonly id: string;
  readonly titleKey: HomeCopyKey;
  readonly descriptionKey: HomeCopyKey;
}

/** The three source families a pharmacy answer can rest on. */
export const HOME_SOURCES: readonly HomeSource[] = [
  {
    id: "registry",
    titleKey: "evidenceRegistryTitle",
    descriptionKey: "evidenceRegistryDescription",
  },
  {
    id: "notice",
    titleKey: "evidenceNoticeTitle",
    descriptionKey: "evidenceNoticeDescription",
  },
  {
    id: "interactions",
    titleKey: "evidenceInteractionTitle",
    descriptionKey: "evidenceInteractionDescription",
  },
];

export interface HomeQuestion {
  readonly id: string;
  readonly titleKey: HomeCopyKey;
  readonly questionKey: HomeCopyKey;
  readonly answerKey: HomeCopyKey;
}

/** The three counter questions the page uses as proof of the product. */
export const HOME_QUESTIONS: readonly HomeQuestion[] = [
  {
    id: "interactions",
    titleKey: "counterInteractionsTitle",
    questionKey: "counterInteractionsQuestion",
    answerKey: "counterInteractionsAnswer",
  },
  {
    id: "equivalents",
    titleKey: "counterEquivalentsTitle",
    questionKey: "counterEquivalentsQuestion",
    answerKey: "counterEquivalentsAnswer",
  },
  {
    id: "dosage",
    titleKey: "counterDosageTitle",
    questionKey: "counterDosageQuestion",
    answerKey: "counterDosageAnswer",
  },
];

export interface HomeLimit {
  readonly id: string;
  readonly titleKey: HomeCopyKey;
  readonly descriptionKey: HomeCopyKey;
}

/** The boundaries the assistant states before it answers. */
export const HOME_LIMITS: readonly HomeLimit[] = [
  {
    id: "sources",
    titleKey: "scopeRuleOneTitle",
    descriptionKey: "scopeRuleOneDescription",
  },
  {
    id: "patients",
    titleKey: "scopeRuleTwoTitle",
    descriptionKey: "scopeRuleTwoDescription",
  },
  {
    id: "disagreement",
    titleKey: "scopeRuleThreeTitle",
    descriptionKey: "scopeRuleThreeDescription",
  },
];

/**
 * The two features the plan strip names per tier.
 *
 * Prices live on the pricing page, where they are read from the billed
 * catalog. The strip only names what each tier is for, so it can never
 * advertise a price the checkout would refuse.
 */
export const LANDING_PLAN_FEATURES: Readonly<Record<BillingTier, readonly PricingCopyKey[]>> = {
  basic: ["tierBasicFeature1", "tierBasicFeature2"],
  standard: ["tierStandardFeature1", "tierStandardFeature2"],
  pro: ["tierProFeature1", "tierProFeature2"],
};
