import * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/** The anonymous branch of the agent view: one card offering sign-in. */
export function AgentSignInCard({ t }: { t: NamespaceTranslate<"agent"> }): React.JSX.Element {
  return (
    <View className="flex-1 justify-center bg-background p-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("signInTitle")}</CardTitle>
          <CardDescription>{t("signInDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/auth/sign-in" asChild>
            <Button>
              <Text>{t("signIn")}</Text>
            </Button>
          </Link>
        </CardContent>
      </Card>
    </View>
  );
}
