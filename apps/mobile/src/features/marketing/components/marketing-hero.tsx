import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { FeatureCard } from "./feature-card";

/**
 * The typographic hero: eyebrow, title, subtitle, and the two entry actions
 * stacked full width. The signed-in visitor gets the home action instead;
 * while the identity read is pending neither action renders.
 */
export function MarketingHero({
  identityPending,
  signedIn,
}: {
  identityPending: boolean;
  signedIn: boolean;
}): React.JSX.Element {
  const t = useTranslations("landing");
  const tabs = useTranslations("tabs");
  return (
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
        {identityPending ? null : signedIn ? (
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
  );
}

/** The three capability cards below the hero, in the landing's order. */
export function MarketingCapabilities(): React.JSX.Element {
  const t = useTranslations("landing");
  return (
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
  );
}
