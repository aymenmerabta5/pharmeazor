import type * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";
import type { SignInFormState } from "../types";

/**
 * The non-password ways in: the OAuth providers, the divider between them
 * and the credentials, and the passkey button. They share the form's pending
 * state but none of its fields.
 */
export function SignInMethods({
  methods,
  pending,
}: {
  methods: SignInFormState["methods"];
  pending: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const disabled = pending || methods.pending;
  return (
    <View className="gap-4">
      <View className="flex-row gap-3">
        <Button
          variant="outline"
          className="h-11 flex-1 rounded-xl px-4"
          textClassName="font-medium"
          disabled={disabled}
          onPress={() => void methods.onOAuth("google")}
        >
          <Text>{t("signIn.oauthGoogle")}</Text>
        </Button>
        <Button
          variant="outline"
          className="h-11 flex-1 rounded-xl px-4"
          textClassName="font-medium"
          disabled={disabled}
          onPress={() => void methods.onOAuth("apple")}
        >
          <Text>{t("signIn.oauthApple")}</Text>
        </Button>
        <Button
          variant="outline"
          className="h-11 flex-1 rounded-xl px-4"
          textClassName="font-medium"
          disabled={disabled}
          onPress={() => void methods.onOAuth("github")}
        >
          <Text>{t("signIn.oauthGitHub")}</Text>
        </Button>
      </View>
      <View className="flex-row items-center gap-3 py-1">
        <View className="h-px flex-1 bg-border" />
        <Text className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
          {t("signIn.or")}
        </Text>
        <View className="h-px flex-1 bg-border" />
      </View>
      <Button
        variant="outline"
        className="h-11 w-full rounded-xl px-4"
        textClassName="font-medium"
        disabled={disabled}
        onPress={() => void methods.onPasskey()}
      >
        <Text>{methods.passkeyPending ? t("signIn.passkeyPending") : t("signIn.passkey")}</Text>
      </Button>
    </View>
  );
}
