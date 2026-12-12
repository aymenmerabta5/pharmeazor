import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Check } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { BILLING_TIERS, TIER_DESCRIPTIONS, TIER_NAMES } from "@/features/pricing/model";
import { useTranslations } from "@/lib/i18n";
import { LANDING_PLAN_FEATURES } from "../model";
import { SectionHead } from "./feature-card";

/**
 * The plan strip.
 *
 * Prices live on the pricing page, where they are read from the billed
 * catalog. The strip only names the three tiers and what each one is for,
 * then sends the reader to the prices.
 */
export function PlansStrip(): React.JSX.Element {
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
