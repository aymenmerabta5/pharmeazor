import type * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Link } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";
import { BrandWordmark } from "@/components/brand-mark";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Text } from "@/components/ui/text";
import { AppMenu } from "@/features/app-shell/app-menu";
import { useTranslations } from "@/lib/i18n";
import { BillingIntervalToggle } from "./components/billing-interval-toggle";
import { PlanCard } from "./components/plan-card";
import { PricingSkeleton } from "./components/pricing-skeleton";
import { usePricingPlans } from "./use-pricing-plans";

/**
 * The public pricing screen.
 *
 * It follows the web pricing page at phone width: the quiet product header,
 * the eyebrow, title and description, the monthly/yearly choice with its
 * billing note, the three tier cards priced from the billed catalog, and the
 * disclaimer footer. The stack owns the bottom inset; the header here owns
 * the top one, as on the marketing screen.
 */
export function PricingScreen(): React.JSX.Element {
  const pricing = useTranslations("pricing");
  const billing = useTranslations("billing");
  const { interval, selectInterval, cards, isPending, readError, signedIn } = usePricingPlans();
  const insets = useSafeAreaInsets();
  const mutedColor = useResolveClassNames("text-muted-foreground").color;

  if (isPending) return <PricingSkeleton />;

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
        contentContainerClassName="w-full max-w-[960px] self-center gap-8 px-5 pt-8"
        contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
      >
        <Link href="/" asChild>
          <Pressable className="min-h-11 flex-row items-center gap-2 self-start active:opacity-60">
            <View accessible={false} className="size-4 items-center justify-center rtl:rotate-180">
              <ArrowLeft size={16} strokeWidth={2} color={mutedColor} />
            </View>
            <Text className="text-sm font-medium text-muted-foreground">
              {pricing("backToChat")}
            </Text>
          </Pressable>
        </Link>

        <View className="gap-3">
          <Text className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
            {pricing("eyebrow")}
          </Text>
          <Text
            accessibilityRole="header"
            className="text-[32px] font-semibold leading-9 tracking-[-0.03em] text-foreground"
          >
            {pricing("title")}
          </Text>
          <Text className="text-base leading-7 text-muted-foreground">
            {pricing("description")}
          </Text>
        </View>

        {signedIn && readError ? (
          <Alert variant="destructive" accessibilityRole="alert">
            <AlertDescription>{billing("dataUnavailable")}</AlertDescription>
          </Alert>
        ) : null}

        <View className="gap-3">
          <BillingIntervalToggle interval={interval} onSelect={selectInterval} />
          <Text className="text-xs leading-5 text-muted-foreground">
            {interval === "yearly" ? pricing("yearlyNote") : pricing("monthlyNote")}
          </Text>
        </View>

        <View className="gap-4">
          {cards.map((plan) => (
            <PlanCard key={plan.tier} plan={plan} />
          ))}
        </View>

        <View className="border-t border-border pt-5">
          <Text className="text-center text-xs leading-5 text-muted-foreground">
            {pricing("disclaimer")}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
