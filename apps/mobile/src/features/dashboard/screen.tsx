import * as React from "react";
import { View, ScrollView, RefreshControl } from "react-native";
import { Link } from "expo-router";
import { useResolveClassNames } from "uniwind";
import { useDashboardIdentity } from "./queries";
import { authUserRole, dashboardIdentityState, dashboardInitials, isAdminUser } from "./model";
import { useAdminOverview } from "./use-admin-overview";
import { SignOutButton } from "@/components/sign-out-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { useTranslations } from "@/lib/i18n";
import { ActionRow } from "./components/action-row";
import { DashboardProfileCard } from "./components/dashboard-profile-card";
import { DashboardSkeleton } from "./components/dashboard-skeleton";
import { AdminOverview } from "./admin-overview";

export function DashboardScreen(): React.JSX.Element {
  const t = useTranslations("dashboard");
  const commonT = useTranslations("common");
  const navigationT = useTranslations("navigation");
  const { user, isPending, error, retry } = useDashboardIdentity();
  const identityState = dashboardIdentityState({ user, isPending, error });
  const admin = isAdminUser(user);
  // The hook lives here so the ScrollView's pull-to-refresh and the overview
  // panels share one query. A non-administrator never starts the request.
  const overview = useAdminOverview({ enabled: admin });
  const refreshColor = useResolveClassNames("text-primary").color;

  if (identityState === "loading") return <DashboardSkeleton />;

  // A failed identity read is not a signed-out visitor.
  if (identityState === "error") {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Alert variant="destructive" accessibilityRole="alert" className="w-full max-w-md">
          <AlertDescription>{commonT("error")}</AlertDescription>
          <Button
            className="mt-3 self-start"
            size="sm"
            variant="outline"
            onPress={() => void retry()}
          >
            <Text>{commonT("retry")}</Text>
          </Button>
        </Alert>
      </View>
    );
  }

  if (!user) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-center text-xl font-semibold">{t("unauthenticatedTitle")}</Text>
        <Text className="text-center text-sm leading-6 text-muted-foreground">
          {t("unauthenticatedDescription")}
        </Text>
        <View className="mt-4">
          <Link href="/auth/sign-in" asChild>
            <Button>
              <Text>{t("signIn")}</Text>
            </Button>
          </Link>
        </View>
      </View>
    );
  }

  const role = authUserRole(user);
  const roleLabel =
    role === "user"
      ? t("identity.roleUser")
      : role === "admin" || role === "superAdmin"
        ? t("identity.roleAdmin")
        : role;
  const name =
    typeof user.name === "string" && user.name.trim() ? user.name : t("identity.nameNotSet");
  const email = String(user.email ?? "");
  const initials = dashboardInitials(user.name, user.email);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        admin ? (
          <RefreshControl
            refreshing={overview.refreshing}
            onRefresh={overview.onRefresh}
            tintColor={typeof refreshColor === "string" ? refreshColor : undefined}
            colors={typeof refreshColor === "string" ? [refreshColor] : undefined}
          />
        ) : undefined
      }
    >
      <View className="w-full max-w-[960px] gap-6 self-center p-5">
        <View className="gap-1">
          <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
            {t("title")}
          </Text>
          <Text className="text-sm leading-6 text-muted-foreground">{t("single.description")}</Text>
        </View>

        <View className="flex-row flex-wrap gap-2">
          <Link href="/settings" asChild>
            <Button variant="outline" size="sm">
              <Text>{t("header.settings")}</Text>
            </Button>
          </Link>
          <SignOutButton />
        </View>

        <DashboardProfileCard
          name={name}
          email={email}
          initials={initials}
          roleLabel={roleLabel}
          admin={admin}
        />

        <Card>
          <CardHeader>
            <CardTitle>{t("actions.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionRow href="/agent" monogram="AI" label={navigationT("agent")} divided={false} />
            <ActionRow href="/settings" monogram="2FA" label={t("actions.security")} divided />
            <ActionRow href="/billing" monogram="BI" label={t("actions.manageBilling")} divided />
          </CardContent>
        </Card>

        {admin ? <AdminOverview workflow={overview} /> : null}
      </View>
    </ScrollView>
  );
}
