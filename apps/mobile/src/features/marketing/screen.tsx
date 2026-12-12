import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Link } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandWordmark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { AppMenu } from "@/features/app-shell/app-menu";
import { useHeaderIdentity } from "@/features/app-shell/queries";
import { useTranslations } from "@/lib/i18n";

/**
 * The public landing screen.
 *
 * It follows the web landing page at phone width: a quiet product header, one
 * typographic hero with the two entry actions stacked full width, and the
 * three capability cards below it. The olive is reserved for the primary
 * action and the card indices, so the page reads as the same product as the
 * web surface instead of a separate brochure.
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
