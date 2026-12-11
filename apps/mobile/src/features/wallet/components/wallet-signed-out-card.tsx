import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/** The wallet body for a visitor without a session: sign in to see a balance. */
export function WalletSignedOutCard({ t }: { t: NamespaceTranslate<"wallet"> }): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("signInRequired")}</CardTitle>
        <CardDescription>{t("signInDescription")}</CardDescription>
      </CardHeader>
      <View className="px-5">
        <Link href="/auth/sign-in" asChild>
          <Button>
            <Text>{t("signIn")}</Text>
          </Button>
        </Link>
      </View>
    </Card>
  );
}
