import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router";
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
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { useCanonicalQueryAuthScope } from "@/lib/query-auth-scope";
import { orpcClient } from "@/lib/orpc";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { ToastProvider } from "@/components/ui/toast";
import { useAuthenticatedLanding } from "@/features/app-shell/use-authenticated-landing";
import { sessionRequestFailed } from "@/features/app-shell/model";
import { AppStack } from "@/features/app-shell/components/app-stack";
import { RouteSkeleton } from "@/features/system/route-skeleton";

const readCurrentApplication = () => orpcClient.me();

/** The landing redirect needs the Query client, so it renders inside the provider. */
function AuthenticatedLanding({ isAuthenticated }: { isAuthenticated: boolean }): null {
  useAuthenticatedLanding(isAuthenticated);
  return null;
}

function AppNavigation() {
  const commonT = useTranslations("common");
  const errorsT = useTranslations("errors");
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
            <AppStack isAuthenticated={isAuthenticated} />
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
