import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/** The signed-in identity card with its profile, admin and billing shortcuts. */
export function DashboardProfileCard({
  name,
  email,
  initials,
  roleLabel,
  admin,
}: {
  name: string;
  email: string;
  initials: string;
  roleLabel: string;
  admin: boolean;
}): React.JSX.Element {
  const t = useTranslations("dashboard");
  return (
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
  );
}
