import * as React from "react";
import { Stack } from "expo-router";
import { Header } from "@/components/header";
import { useTranslations } from "@/lib/i18n";

/**
 * The application's navigation graph.
 *
 * It lives beside the provider shell instead of inside it so the provider file
 * keeps only wiring; the guard flips the protected screens in place.
 */
export function AppStack({ isAuthenticated }: { isAuthenticated: boolean }): React.JSX.Element {
  const t = useTranslations("navigation");
  const billingT = useTranslations("billing");
  return (
    <Stack screenOptions={{ header: () => <Header /> }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="2fa" options={{ title: t("twoFactor") }} />
      <Stack.Screen name="auth" options={{ headerShown: false }} />
      <Stack.Screen name="pricing" options={{ headerShown: false }} />
      <Stack.Screen name="checkout" options={{ headerShown: false }} />
      <Stack.Screen name="share/[token]" options={{ headerShown: false }} />
      <Stack.Screen name="maintenance" options={{ headerShown: false }} />
      <Stack.Screen name="forbidden" options={{ headerShown: false }} />
      <Stack.Screen name="unauthorized" options={{ headerShown: false }} />
      <Stack.Protected guard={isAuthenticated}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="dashboard" options={{ title: t("dashboard") }} />
        <Stack.Screen name="settings" options={{ title: t("settings") }} />
        <Stack.Screen name="workspace" options={{ title: t("workspace") }} />
        <Stack.Screen name="admin" options={{ title: t("admin") }} />
        <Stack.Screen name="billing" options={{ title: t("billing") }} />
        <Stack.Screen name="agent" options={{ title: t("agent") }} />
        <Stack.Screen name="admin-payments" options={{ title: billingT("manualQueue") }} />
      </Stack.Protected>
    </Stack>
  );
}
