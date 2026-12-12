import type * as React from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandWordmark } from "@/components/brand-mark";
import { Text } from "@/components/ui/text";
import { AppMenu } from "@/features/app-shell/app-menu";
import { useHeaderIdentity } from "@/features/app-shell/queries";
import { useTranslations } from "@/lib/i18n";
import { CloseSection } from "./components/close-section";
import { CounterSection } from "./components/counter-section";
import { EvidenceSection } from "./components/evidence-section";
import { MarketingCapabilities, MarketingHero } from "./components/marketing-hero";
import { PlansStrip } from "./components/plans-strip";
import { ScopeSection } from "./components/scope-section";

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
        <MarketingHero identityPending={isPending} signedIn={Boolean(user)} />
        <MarketingCapabilities />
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
