import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { useSignOut } from "@/features/app-shell/use-sign-out";
import type { ProfileLink } from "./model";
import { ProfileView } from "./components/profile-view";
import { ProfileSkeleton } from "./components/profile-skeleton";
import { profileInitials, profileRole } from "./model";
import { useProfileIdentity } from "./queries";

export function ProfileScreen(): React.JSX.Element {
  const t = useTranslations("profile");
  const tabs = useTranslations("tabs");
  const header = useTranslations("header");
  const agent = useTranslations("agent");
  const wallet = useTranslations("wallet");
  const dashboard = useTranslations("dashboard");
  const errors = useTranslations("errors");
  const common = useTranslations("common");
  const { user, isPending, error, retry } = useProfileIdentity();
  const { pending: signOutPending, signOut } = useSignOut();

  if (isPending) return <ProfileSkeleton />;
  if (error)
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Alert accessibilityRole="alert" variant="destructive">
          <AlertTitle>{errors("genericTitle")}</AlertTitle>
          <AlertDescription>{errors("genericDescription")}</AlertDescription>
        </Alert>
        <Button onPress={() => void retry()}>
          <Text>{common("retry")}</Text>
        </Button>
      </View>
    );

  const role = profileRole(user);
  const name = typeof user?.name === "string" && user.name.trim() ? user.name : t("nameNotSet");
  const email = typeof user?.email === "string" ? user.email : null;
  const links: ProfileLink[] = [
    {
      key: "dashboard",
      label: t("dashboard"),
      description: t("dashboardDescription"),
      monogram: "D",
      href: "/dashboard",
    },
    {
      key: "assistant",
      label: tabs("assistant"),
      description: agent("mobileDescription"),
      monogram: "AI",
      href: "/assistant",
    },
    {
      key: "billing",
      label: header("billing"),
      description: wallet("description"),
      monogram: "B",
      href: "/billing",
    },
    {
      key: "wallet",
      label: t("wallet"),
      description: t("walletDescription"),
      monogram: "W",
      href: "/wallet",
    },
    {
      key: "settings",
      label: t("settings"),
      description: t("settingsDescription"),
      monogram: "S",
      href: "/settings",
    },
    {
      key: "workspace",
      label: t("workspace"),
      description: t("workspaceDescription"),
      monogram: "O",
      href: "/workspace",
    },
  ];
  if (role === "admin" || role === "superAdmin") {
    links.push({
      key: "admin",
      label: t("admin"),
      description: t("adminDescription"),
      monogram: "A",
      href: "/admin",
    });
  }

  return (
    <ProfileView
      name={name}
      email={email}
      initials={profileInitials(user?.name, email)}
      roleLabel={t(`roles.${role}`)}
      kicker={t("kicker")}
      title={t("title")}
      description={t("description")}
      editProfileLabel={dashboard("identity.editProfile")}
      quickLinksTitle={t("quickLinks")}
      links={links}
      accountTitle={t("account")}
      emailLabel={t("email")}
      languageTitle={t("language")}
      languageDescription={t("languageDescription")}
      signOutLabel={t("signOut")}
      signOutPending={signOutPending}
      onSignOut={() => void signOut()}
    />
  );
}
