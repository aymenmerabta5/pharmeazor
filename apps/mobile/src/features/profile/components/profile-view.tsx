import type * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Link, type Href } from "expo-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { LocaleSwitcher } from "@/lib/i18n";

export interface ProfileLink {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly monogram: string;
  readonly href: Href;
}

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

      <View className="overflow-hidden rounded-3xl border border-primary/25 bg-card p-5">
        <View
          pointerEvents="none"
          className="absolute -end-14 -top-20 size-52 rounded-full bg-primary/10"
        />
        <View className="flex-row items-center gap-4">
          <View className="size-16 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <Text className="text-xl font-semibold text-primary">{initials}</Text>
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-2xl font-semibold tracking-tight">{name}</Text>
            {email ? (
              <Text className="text-sm leading-6 text-muted-foreground">{email}</Text>
            ) : null}
            <View className="mt-1 flex-row flex-wrap items-center gap-2">
              <Badge variant="secondary">
                <Text>{roleLabel}</Text>
              </Badge>
            </View>
          </View>
        </View>
      </View>

      <Card>
        <CardHeader>
          <CardTitle>{quickLinksTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          {links.map((link, index) => (
            <Link key={link.key} href={link.href} asChild>
              <Pressable
                accessibilityRole="link"
                className={
                  index === 0
                    ? "min-h-16 flex-row items-center gap-3 py-3 active:opacity-70"
                    : "min-h-16 flex-row items-center gap-3 border-t border-border py-3 active:opacity-70"
                }
              >
                <View className="size-10 shrink-0 items-center justify-center rounded-lg bg-secondary">
                  <Text className="text-[10px] font-bold tracking-wide text-primary">
                    {link.monogram}
                  </Text>
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="text-sm font-medium">{link.label}</Text>
                  <Text className="text-xs leading-5 text-muted-foreground">
                    {link.description}
                  </Text>
                </View>
                <Text className="text-lg text-muted-foreground">›</Text>
              </Pressable>
            </Link>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{accountTitle}</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <View className="flex-row items-baseline justify-between gap-3">
            <Text className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
              {emailLabel}
            </Text>
            <Text className="min-w-0 flex-1 text-end text-sm" numberOfLines={1}>
              {email ?? ""}
            </Text>
          </View>
          <Badge variant="secondary">
            <Text>{roleLabel}</Text>
          </Badge>
        </CardContent>
        <CardFooter className="border-t border-border pt-4">
          <Button
            variant="outline"
            className="border-destructive/40 bg-card"
            isLoading={signOutPending}
            disabled={signOutPending}
            onPress={onSignOut}
          >
            <Text className="text-destructive">{signOutLabel}</Text>
          </Button>
        </CardFooter>
      </Card>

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
