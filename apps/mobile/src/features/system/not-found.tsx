import * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { useRequestedPathname } from "./use-requested-pathname";

/** Routes behind the root layout's protected gate (components/providers). */
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/settings",
  "/workspace",
  "/admin",
  "/billing",
  "/agent",
];

export function NotFoundScreen(): React.JSX.Element {
  const t = useTranslations("errors");
  const pathname = useRequestedPathname();
  const needsSignIn = PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  return (
    <View className="flex-1 items-center justify-center bg-background px-5 py-10">
      <View className="w-full max-w-[440px] gap-6">
        <View className="gap-2">
          <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight">
            {t("notFoundTitle")}
          </Text>
          <Text className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
            {t("notFoundDescription")}
          </Text>
        </View>
        <View className="flex-row flex-wrap gap-3">
          <Link href="/" asChild>
            <Button>
              <Text>{t("backHome")}</Text>
            </Button>
          </Link>
          {needsSignIn ? (
            <Link href="/auth/sign-in" asChild>
              <Button variant="outline">
                <Text>{t("signIn")}</Text>
              </Button>
            </Link>
          ) : null}
        </View>
      </View>
    </View>
  );
}
