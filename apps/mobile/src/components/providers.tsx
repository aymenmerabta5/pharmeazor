import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { StatusBar } from "expo-status-bar";
import { useLayoutEffect, useMemo } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { makeNativeQueryClient, nativeQueryCacheScope } from "@/lib/query-client";
import { useOfflineSync } from "@/hooks/use-offline";
import { meQueryKey } from "@/hooks/use-me";

import { ExpoAnalyticsProvider } from "@/lib/analytics";

import { PlatformI18nProvider, useTranslations } from "@/lib/i18n";
import { ThemePreferenceProvider, useThemePreference } from "@/lib/theme-preference";
import { authClient } from "@/lib/auth-client";
import { Header } from "@/components/header";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { useCanonicalQueryAuthScope } from "@/lib/query-auth-scope";
import { orpcClient } from "@/lib/orpc";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { ToastProvider } from "@/components/ui/toast";
import { useAuthenticatedLanding } from "@/features/app-shell/use-authenticated-landing";
import { sessionRequestFailed } from "@/features/app-shell/model";
import { RouteSkeleton } from "@/features/system/route-skeleton";

const readCurrentApplication = () => orpcClient.me();

/** The landing redirect needs the Query client, so it renders inside the provider. */
function AuthenticatedLanding({ isAuthenticated }: { isAuthenticated: boolean }): null {
  useAuthenticatedLanding(isAuthenticated);
  return null;
}

function AppNavigation() {
  const t = useTranslations("navigation");
  const commonT = useTranslations("common");
  const errorsT = useTranslations("errors");
  const billingT = useTranslations("billing");
  const {
    data: session,
    isPending: sessionPending,
    error: sessionError,
    refetch: refetchSession,
  } = authClient.useSession();
  const queryClient = useMemo(() => makeNativeQueryClient(), []);
  const canonical = useCanonicalQueryAuthScope(
    queryClient,
    session,
    sessionPending,
    readCurrentApplication,
  );
  const isAuthenticated = canonical.scope !== null;
  const sessionFailed = sessionRequestFailed({
    hasSession: Boolean(session),
    error: sessionError,
  });
  const cacheScope =
    canonical.isPending || canonical.error ? null : nativeQueryCacheScope(canonical.scope);
  useOfflineSync(queryClient, cacheScope);
  const { resolvedScheme } = useThemePreference();
  const colorScheme = resolvedScheme;
  const [background, card, text, border, primary] = useCSSVariable([
    "--color-background",
    "--color-card",
    "--color-foreground",
    "--color-border",
    "--color-primary",
  ]);
  // Navigation paints its own surfaces behind every screen, so it has to use
  // the app palette instead of React Navigation's stock light theme.
  const navigationTheme = useMemo(() => {
    const base = colorScheme === "dark" ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: typeof primary === "string" ? primary : base.colors.primary,
        background: typeof background === "string" ? background : base.colors.background,
        card: typeof card === "string" ? card : base.colors.card,
        text: typeof text === "string" ? text : base.colors.text,
        border: typeof border === "string" ? border : base.colors.border,
      },
    };
  }, [colorScheme, background, card, text, border, primary]);
  // The canonical bootstrap read is the same "me" payload every surface asks
  // for; seeding it under the shared auth-scoped key avoids a second request
  // once the protected stack mounts.
  useLayoutEffect(() => {
    if (!canonical.scope || !canonical.currentRequest) return;
    queryClient.setQueryData(meQueryKey(canonical.scope), canonical.currentRequest);
  }, [canonical.currentRequest, canonical.scope, queryClient]);
  if (canonical.error)
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text accessibilityRole="alert">{commonT("error")}</Text>
        <Button onPress={canonical.retry}>
          <Text>{commonT("retry")}</Text>
        </Button>
      </View>
    );

  // A session request that failed is not a sign-out: keep the visitor on a
  // retryable error surface instead of letting the guard fall through to the
  // public landing page. `isAuthenticated` stays false, so nothing protected
  // is ever mounted from this branch.
  if (sessionFailed)
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text accessibilityRole="alert" className="text-center text-lg font-semibold">
          {errorsT("genericTitle")}
        </Text>
        <Text className="text-center text-sm text-muted-foreground">
          {errorsT("genericDescription")}
        </Text>
        <Button onPress={() => void refetchSession()} disabled={sessionPending}>
          <Text>{commonT("retry")}</Text>
        </Button>
      </View>
    );

  return (
    <QueryClientProvider client={queryClient}>
      <AuthenticatedLanding isAuthenticated={isAuthenticated} />
      {canonical.isPending ? (
        <RouteSkeleton />
      ) : (
        <ThemeProvider value={navigationTheme}>
          <ToastProvider>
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
          </ToastProvider>
        </ThemeProvider>
      )}

      <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
    </QueryClientProvider>
  );
}

export function ExpoRootLayout() {
  const app = <AppNavigation />;
  const analyticsApp = <ExpoAnalyticsProvider>{app}</ExpoAnalyticsProvider>;
  const instrumentedApp = <PlatformI18nProvider>{analyticsApp}</PlatformI18nProvider>;

  return (
    <SafeAreaProvider>
      <ThemePreferenceProvider>{instrumentedApp}</ThemePreferenceProvider>
    </SafeAreaProvider>
  );
}
