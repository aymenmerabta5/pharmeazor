import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { LocaleSwitcher } from "@/lib/i18n";
import type { ProfileLink } from "../model";
import { ProfileAccountCard } from "./profile-account-card";
import { ProfileIdentityCard } from "./profile-identity-card";
import { ProfileQuickLinksCard } from "./profile-quick-links-card";

/**
 * The account tab.
 *
 * Identity first, then destinations as a list. A list beats a grid on a phone:
 * every row keeps a 44 px target, the description stays readable, and the
 * chevron makes the destination obvious without an icon package.
 */
export function ProfileView({
  name,
  email,
  initials,
  roleLabel,
  kicker,
  title,
  description,
  editProfileLabel,
  quickLinksTitle,
  links,
  accountTitle,
  emailLabel,
  languageTitle,
  languageDescription,
  signOutLabel,
  signOutPending,
  onSignOut,
}: {
  name: string | null;
  email: string | null;
  initials: string;
  roleLabel: string;
  kicker: string;
  title: string;
  description: string;
  editProfileLabel: string;
  quickLinksTitle: string;
  links: readonly ProfileLink[];
  accountTitle: string;
  emailLabel: string;
  languageTitle: string;
  languageDescription: string;
  signOutLabel: string;
  signOutPending: boolean;
  onSignOut: () => void;
}): React.JSX.Element {
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-5 px-5 pb-8 pt-4"
      contentInsetAdjustmentBehavior="automatic"
    >
      <View className="gap-1">
        <Text className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
          {kicker}
        </Text>
        <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
          {title}
        </Text>
        <Text className="text-sm leading-6 text-muted-foreground">{description}</Text>
      </View>

      <ProfileIdentityCard
        name={name}
        email={email}
        initials={initials}
        roleLabel={roleLabel}
        editProfileLabel={editProfileLabel}
      />

      <ProfileQuickLinksCard title={quickLinksTitle} links={links} />

      <ProfileAccountCard
        title={accountTitle}
        emailLabel={emailLabel}
        email={email}
        roleLabel={roleLabel}
        signOutLabel={signOutLabel}
        signOutPending={signOutPending}
        onSignOut={onSignOut}
      />

      <Card>
        <CardHeader>
          <CardTitle>{languageTitle}</CardTitle>
          <CardDescription>{languageDescription}</CardDescription>
        </CardHeader>
        <CardContent>
          <LocaleSwitcher />
        </CardContent>
      </Card>
    </ScrollView>
  );
}
