import * as React from "react";
import { Pressable, View, ScrollView } from "react-native";
import { Link, type Href } from "expo-router";
import { useDashboardIdentity } from "./queries";
import { authUserRole, isAdminUser } from "./model";
import { SignOutButton } from "@/components/sign-out-button";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useTranslations } from "@/lib/i18n";
import { DashboardSkeleton } from "./components/dashboard-skeleton";
import { AdminOverview } from "./admin-overview";

function dashboardInitials(name: unknown, email: unknown): string {
  const source =
    (typeof name === "string" && name.trim()) || (typeof email === "string" ? email : "U");
  const parts = source.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "U";
  const last = parts[parts.length - 1] ?? first;
  return (parts.length > 1 ? first.charAt(0) + last.charAt(0) : first.slice(0, 2)).toUpperCase();
}

/** One destination row: leading tile, label, trailing chevron. */
function ActionRow({
  href,
  monogram,
  label,
  divided,
}: {
  href: Href;
  monogram: string;
  label: string;
  divided: boolean;
}): React.JSX.Element {
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="link"
        className={
          divided
            ? "min-h-16 flex-row items-center gap-3 border-t border-border py-3 active:opacity-70"
            : "min-h-16 flex-row items-center gap-3 py-3 active:opacity-70"
        }
      >
        <View className="size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Text className="text-xs font-bold tracking-wide text-muted-foreground">{monogram}</Text>
        </View>
        <Text className="min-w-0 flex-1 text-sm font-medium">{label}</Text>
        <Text className="text-lg text-muted-foreground">›</Text>
      </Pressable>
    </Link>
  );
}

export function DashboardScreen(): React.JSX.Element {
  const t = useTranslations("dashboard");
  const navigationT = useTranslations("navigation");
  const { user, isPending } = useDashboardIdentity();

  if (isPending) return <DashboardSkeleton />;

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
  const admin = isAdminUser(user);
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
    <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic">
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

        <Card>
          <CardHeader>
            <View className="flex-row items-center justify-between gap-3">
              <CardTitle>{t("single.profileTitle")}</CardTitle>
              <Badge variant="secondary">
                <Text>{roleLabel}</Text>
              </Badge>
            </View>
          </CardHeader>
          <CardContent className="gap-6">
            <View className="flex-row items-center gap-4">
              <View className="size-16 shrink-0 items-center justify-center rounded-2xl bg-primary/10">
                <Text className="text-xl font-semibold text-primary">{initials}</Text>
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-xl font-semibold tracking-tight">{name}</Text>
                <Text className="text-sm leading-6 text-muted-foreground">{email}</Text>
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <Link href="/settings" asChild>
                <Button size="sm">
                  <Text>{t("identity.editProfile")}</Text>
                </Button>
              </Link>
              {admin ? (
                <Link href="/admin" asChild>
                  <Button variant="outline" size="sm">
                    <Text>{t("identity.admin")}</Text>
                  </Button>
                </Link>
              ) : null}
              <Link href="/billing" asChild>
                <Button variant="outline" size="sm">
                  <Text>{t("identity.billing")}</Text>
                </Button>
              </Link>
            </View>
          </CardContent>
        </Card>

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

        {admin ? <AdminOverview /> : null}
      </View>
    </ScrollView>
  );
}
