import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Link } from "expo-router";
import { BookOpenCheck, Check, ShieldCheck } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";
import { BrandWordmark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { AppMenu } from "@/features/app-shell/app-menu";
import { useHeaderIdentity } from "@/features/app-shell/queries";
import { BILLING_TIERS, TIER_DESCRIPTIONS, TIER_NAMES } from "@/features/pricing/model";
import { useTranslations } from "@/lib/i18n";
import { HOME_LIMITS, HOME_QUESTIONS, HOME_SOURCES, LANDING_PLAN_FEATURES } from "./model";

/**
 * The public landing screen.
 *
 * It follows the web landing page at phone width: a quiet product header, one
 * typographic hero with the two entry actions stacked full width, and the
 * three capability cards below it. The olive is reserved for the primary
 * action and the card indices, so the page reads as the same product as the
 * web surface instead of a separate brochure.
 *
 * Below the hero the sections follow the web order — the anatomy of a cited
 * answer, the counter questions, the limits, the plan strip, and one closing
 * action — each stacked as phone-width cards under the same section head.
 */
export function MarketingScreen(): React.JSX.Element {
  const t = useTranslations("landing");
  const tabs = useTranslations("tabs");
  const { user, isPending } = useHeaderIdentity();
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="border-b border-border bg-background">
        <View className="h-16 flex-row items-center justify-between gap-3 px-5">
          <BrandWordmark />
          <AppMenu />
        </View>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-8 px-5 pt-8"
        contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
      >
        <View className="gap-4">
          <Text className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
            {t("eyebrow")}
          </Text>
          <Text
            accessibilityRole="header"
            className="text-[40px] font-semibold leading-[42px] tracking-[-0.045em] text-foreground"
          >
            {t("title")}
            {"\n"}
            <Text className="text-[40px] font-semibold leading-[42px] tracking-[-0.045em] text-foreground">
              {t("titleAccent")}
            </Text>
          </Text>
          <Text className="text-base leading-7 text-muted-foreground">{t("subtitle")}</Text>
          <View className="gap-3 pt-3">
            {isPending ? null : user ? (
              <Link href="/home" asChild>
                <Button size="lg" className="w-full">
                  {tabs("home")}
                </Button>
              </Link>
            ) : (
              <>
                <Link href="/auth/sign-up" asChild>
                  <Button size="lg" className="w-full">
                    {t("signUp")}
                  </Button>
                </Link>
                <Link href="/auth/sign-in" asChild>
                  <Button variant="outline" size="lg" className="w-full">
                    {t("signIn")}
                  </Button>
                </Link>
              </>
            )}
          </View>
        </View>

        <View className="gap-3">
          <FeatureCard
            index="01"
            title={t("featureSearchTitle")}
            description={t("featureSearchDescription")}
          />
          <FeatureCard
            index="02"
            title={t("featureWalletTitle")}
            description={t("featureWalletDescription")}
          />
          <FeatureCard
            index="03"
            title={t("featureSecureTitle")}
            description={t("featureSecureDescription")}
          />
        </View>

        <EvidenceSection />
        <CounterSection />
        <ScopeSection />
        <PlansStrip />
        <CloseSection />

        <View className="border-t border-border pt-5">
          <Text className="text-center text-xs leading-5 text-muted-foreground">
            {t("disclaimer")}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

/**
 * One capability card, in the web landing's source-card grammar: a green
 * ordinal, a short title, and one sentence of plain explanation.
 */
function FeatureCard({
  index,
  title,
  description,
}: {
  index: string;
  title: string;
  description: string;
}): React.JSX.Element {
  return (
    <View className="gap-3 rounded-[18px] border border-border bg-card p-5">
      <Text className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
        {index}
      </Text>
      <View className="gap-1.5">
        <Text className="text-lg font-semibold tracking-tight text-foreground">{title}</Text>
        <Text className="text-sm leading-6 text-muted-foreground">{description}</Text>
      </View>
    </View>
  );
}

/** A section head in the web landing grammar: eyebrow, title, lead. */
function SectionHead({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}): React.JSX.Element {
  return (
    <View className="gap-2">
      <Text className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
        {eyebrow}
      </Text>
      <Text
        accessibilityRole="header"
        className="text-2xl font-semibold leading-8 tracking-tight text-foreground"
      >
        {title}
      </Text>
      <Text className="text-sm leading-6 text-muted-foreground">{description}</Text>
    </View>
  );
}

/**
 * The anatomy of an answer.
 *
 * The three cards name the source families a pharmacy answer can rest on, and
 * the strip underneath states the rule that keeps them attached: a claim
 * without a passage is not shipped.
 */
function EvidenceSection(): React.JSX.Element {
  const t = useTranslations("home");
  const iconColor = useResolveClassNames("text-primary").color;
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("evidenceEyebrow")}
        title={t("evidenceTitle")}
        description={t("evidenceDescription")}
      />
      <View className="gap-3">
        {HOME_SOURCES.map((source, index) => (
          <FeatureCard
            key={source.id}
            index={String(index + 1).padStart(2, "0")}
            title={t(source.titleKey)}
            description={t(source.descriptionKey)}
          />
        ))}
      </View>
      <View className="flex-row items-start gap-3">
        <BookOpenCheck size={20} strokeWidth={1.8} color={iconColor} />
        <Text className="min-w-0 flex-1 text-sm leading-6 text-muted-foreground">
          {t("counterSourceNote")}
        </Text>
      </View>
    </View>
  );
}

/**
 * The counter questions.
 *
 * Each card is a real question with the shape of the answer under it. The
 * cards are not feature names; they are the work the assistant is asked to do.
 */
function CounterSection(): React.JSX.Element {
  const t = useTranslations("home");
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("counterEyebrow")}
        title={t("counterTitle")}
        description={t("counterDescription")}
      />
      <View className="gap-3">
        {HOME_QUESTIONS.map((question, index) => (
          <View key={question.id} className="gap-3 rounded-[18px] border border-border bg-card p-5">
            <Text className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
              {String(index + 1).padStart(2, "0")}
            </Text>
            <View className="gap-1.5">
              <Text className="text-lg font-semibold tracking-tight text-foreground">
                {t(question.titleKey)}
              </Text>
              <Text className="text-sm font-medium leading-6 text-foreground">
                {t(question.questionKey)}
              </Text>
              <Text className="text-sm leading-6 text-muted-foreground">
                {t(question.answerKey)}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * The limits band.
 *
 * A pharmacy assistant earns trust by stating what it will not do. The three
 * rules stack as icon rows under the section head, one commitment per row.
 */
function ScopeSection(): React.JSX.Element {
  const t = useTranslations("home");
  const iconColor = useResolveClassNames("text-primary").color;
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("scopeEyebrow")}
        title={t("scopeTitle")}
        description={t("scopeDescription")}
      />
      <View className="gap-4">
        {HOME_LIMITS.map((limit) => (
          <View key={limit.id} className="flex-row items-start gap-3">
            <ShieldCheck size={20} strokeWidth={1.8} color={iconColor} />
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-base font-semibold tracking-tight text-foreground">
                {t(limit.titleKey)}
              </Text>
              <Text className="text-sm leading-6 text-muted-foreground">
                {t(limit.descriptionKey)}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * The plan strip.
 *
 * Prices live on the pricing page, where they are read from the billed
 * catalog. The strip only names the three tiers and what each one is for,
 * then sends the reader to the prices.
 */
function PlansStrip(): React.JSX.Element {
  const t = useTranslations("home");
  const pricing = useTranslations("pricing");
  const checkColor = useResolveClassNames("text-primary").color;
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("plansEyebrow")}
        title={t("plansTitle")}
        description={t("plansDescription")}
      />
      <View className="gap-3">
        {BILLING_TIERS.map((tier, index) => (
          <View key={tier} className="gap-3 rounded-[18px] border border-border bg-card p-5">
            <Text className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
              {String(index + 1).padStart(2, "0")}
            </Text>
            <View className="gap-1.5">
              <Text className="text-lg font-semibold tracking-tight text-foreground">
                {pricing(TIER_NAMES[tier])}
              </Text>
              <Text className="text-sm leading-6 text-muted-foreground">
                {pricing(TIER_DESCRIPTIONS[tier])}
              </Text>
            </View>
            <View className="gap-2">
              {LANDING_PLAN_FEATURES[tier].map((feature) => (
                <View key={feature} className="flex-row items-start gap-2">
                  <Check size={16} strokeWidth={2} color={checkColor} />
                  <Text className="min-w-0 flex-1 text-sm leading-6 text-muted-foreground">
                    {pricing(feature)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ))}
      </View>
      <View className="gap-3">
        <Link href="/pricing" asChild>
          <Button size="lg" className="w-full">
            {t("plansCta")}
          </Button>
        </Link>
        <Text className="text-center text-xs leading-5 text-muted-foreground">
          {t("plansNote")}
        </Text>
      </View>
    </View>
  );
}

/** The closing statement: one promise and one action. */
function CloseSection(): React.JSX.Element {
  const t = useTranslations("home");
  return (
    <View className="items-center gap-3 text-center">
      <Text className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
        {t("closeEyebrow")}
      </Text>
      <Text
        accessibilityRole="header"
        className="text-center text-[28px] font-semibold leading-8 tracking-tight text-foreground"
      >
        {t("closeTitle")}
      </Text>
      <Text className="text-center text-sm leading-6 text-muted-foreground">
        {t("closeDescription")}
      </Text>
      <View className="w-full pt-2">
        <Link href="/pricing" asChild>
          <Button size="lg" className="w-full">
            {t("closePrimary")}
          </Button>
        </Link>
      </View>
    </View>
  );
}
