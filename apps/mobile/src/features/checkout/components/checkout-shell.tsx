import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/**
 * The frame every checkout state renders in: the scroll surface, the
 * phone-width column, and the eyebrow/title/description header. The provider
 * return confirmation is the one state that renders without the header.
 */
export function CheckoutShell({
  spacious = false,
  showHeader = true,
  children,
}: {
  spacious?: boolean;
  showHeader?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
      <View
        className={
          spacious
            ? "w-full max-w-[960px] self-center gap-8 px-5 py-8"
            : "w-full max-w-[960px] self-center gap-6 p-5"
        }
      >
        {showHeader ? <CheckoutHeader /> : null}
        {children}
      </View>
    </ScrollView>
  );
}

function CheckoutHeader(): React.JSX.Element {
  const t = useTranslations("checkout");
  return (
    <View className="gap-2">
      <Text className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
        {t("eyebrow")}
      </Text>
      <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
        {t("title")}
      </Text>
      <Text className="max-w-[65ch] text-sm leading-6 text-muted-foreground">
        {t("description")}
      </Text>
    </View>
  );
}
