import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { HomeHero } from "./components/home-hero";
import { HomePrompt } from "./components/home-prompt";
import { HomeSkeleton } from "./components/home-skeleton";
import { HomeSuggestions } from "./components/home-suggestions";
import { HomeTools } from "./components/home-tools";
import { useHomeIdentity } from "./queries";
import { useHomePrompt } from "./use-home-prompt";

const SUGGESTION_KEYS = ["interactions", "equivalents", "dosage", "safety"] as const;

const TOOL_KEYS = [
  { key: "wallet", label: "openWallet", href: "/billing" },
  { key: "assistant", label: "openAssistant", href: "/assistant" },
] as const;

/**
 * The signed-in home screen.
 *
 * It answers three questions in one glance: who am I, what can I ask, and
 * where else can I go. The prompt owns the typed question; suggestions call
 * the same route directly.
 */
export function HomeScreen(): React.JSX.Element {
  const t = useTranslations("welcome");
  const errors = useTranslations("errors");
  const common = useTranslations("common");
  const { direction } = usePlatformI18n();
  const { user, isPending, error, retry } = useHomeIdentity();
  const { form, ask } = useHomePrompt();

  if (isPending) return <HomeSkeleton />;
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

  const firstName = user?.name?.trim().split(/\s+/)[0] ?? "";
  const suggestions = SUGGESTION_KEYS.map((key) => ({
    key,
    label: t(`suggestions.${key}.label`),
    question: t(`suggestions.${key}.question`),
  }));
  const tools = TOOL_KEYS.map((tool) => ({
    key: tool.key,
    label: t(tool.label),
    href: tool.href,
  }));

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 px-5 pb-10 pt-2"
      keyboardShouldPersistTaps="handled"
    >
      <HomeHero
        greeting={firstName ? t("greeting", { name: firstName }) : t("greetingNoName")}
        title={t("title")}
        description={t("description")}
        prompt={
          <HomePrompt
            form={form}
            label={t("inputLabel")}
            placeholder={t("inputPlaceholder")}
            sendLabel={t("send")}
            rtl={direction === "rtl"}
            onSend={() => void form.handleSubmit()}
          />
        }
      />
      <HomeSuggestions title={t("tryAsking")} items={suggestions} onSelect={ask} />
      <HomeTools title={t("toolsTitle")} items={tools} />
      <HomeDisclaimer text={t("disclaimer")} />
    </ScrollView>
  );
}

function HomeDisclaimer({ text }: { text: string }): React.JSX.Element {
  return <Text className="px-2 text-center text-xs leading-5 text-muted-foreground">{text}</Text>;
}
