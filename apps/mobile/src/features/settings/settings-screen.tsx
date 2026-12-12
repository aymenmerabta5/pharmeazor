import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Link } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useSurfaceTranslations } from "@/lib/translations";
import { useSettingsIdentityQuery } from "./queries";
import { useProfileForm } from "./use-profile-form";
import { ProfileView } from "./components/profile-view";
import { SettingsSkeleton } from "./components/settings-skeleton";
import type { SettingsUser } from "./model";
import { usePasswordForm } from "./use-password-form";
import { useTwoFactorSettings } from "./use-two-factor-settings";
import { PasswordView } from "./components/password-view";
import { TwoFactorView } from "./components/two-factor-view";
import { useIdentitySessions } from "./use-identity-sessions";
import { SessionsView } from "./components/sessions-view";
import { DangerZoneCard } from "@/features/account-deletion/account-deletion";
import { QuotaCard } from "./quota-card";

export function SettingsScreen(): React.JSX.Element {
  const identity = useSettingsIdentityQuery();
  const t = useSurfaceTranslations("settings");
  const errors = useSurfaceTranslations("errors");
  const common = useSurfaceTranslations("common");
  if (identity.isPending) return <SettingsSkeleton />;
  if (identity.error)
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Alert accessibilityRole="alert" variant="destructive">
          <AlertTitle>{errors("genericTitle")}</AlertTitle>
          <AlertDescription>{errors("genericDescription")}</AlertDescription>
        </Alert>
        <Button onPress={() => void identity.retry()}>
          <Text>{common("retry")}</Text>
        </Button>
      </View>
    );
  if (!identity.user)
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-2xl font-bold">{t("native.signInRequired")}</Text>
        <Link href="/auth/sign-in" asChild>
          <Button>
            <Text>{t("native.signIn")}</Text>
          </Button>
        </Link>
      </View>
    );
  return <SettingsPanels key={identity.user.id + ":" + identity.sessionId} user={identity.user} />;
}
function SettingsPanels({ user }: { user: SettingsUser }): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
    >
      <View className="w-full max-w-[760px] self-center gap-5 p-5">
        <View className="gap-1">
          <Text className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
            {t("native.kicker")}
          </Text>
          <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
            {t("title")}
          </Text>
          <Text className="text-sm leading-6 text-muted-foreground">{t("description")}</Text>
        </View>
        <View
          accessibilityRole="tablist"
          className="flex-row flex-wrap items-center gap-1 border-b border-border/70 pb-3"
        >
          <View
            accessible
            accessibilityRole="tab"
            accessibilityState={{ selected: true }}
            className="h-10 justify-center rounded-md bg-secondary px-4"
          >
            <Text className="text-[13px] font-semibold text-secondary-foreground">
              {t("title")}
            </Text>
          </View>
          <Link href="/billing" asChild>
            <Button size="sm" variant="ghost">
              <Text>{t("billing")}</Text>
            </Button>
          </Link>
          <Link href="/workspace" asChild>
            <Button size="sm" variant="ghost">
              <Text>{t("native.organizations")}</Text>
            </Button>
          </Link>
        </View>
        <ProfileSection key={user.id} user={user} />
        <QuotaCard />
        {/* Passkeys are web-only for now: identityPasskeyCapability.status is
            "unsupported" on Expo because the pinned Better Auth passkey client
            is browser WebAuthn-only and no audited native binding is installed. */}
        <PasswordSection />
        <TwoFactorSection />
        <SessionsSection />
        <DangerZoneCard />
      </View>
    </ScrollView>
  );
}
function ProfileSection({ user }: { user: SettingsUser }): React.JSX.Element {
  const model = useProfileForm(user.name ?? "");
  return <ProfileView model={model} email={user.email} />;
}
function PasswordSection(): React.JSX.Element {
  const model = usePasswordForm();
  return <PasswordView model={model} />;
}
function TwoFactorSection(): React.JSX.Element {
  const model = useTwoFactorSettings();
  return <TwoFactorView model={model} />;
}
function SessionsSection(): React.JSX.Element {
  const model = useIdentitySessions({});
  return <SessionsView model={model} />;
}
