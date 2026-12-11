import type * as React from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandMark } from "@/components/brand-mark";
import { Text } from "@/components/ui/text";
import { AuthBackLink } from "./auth-links";

/**
 * The shared auth composition, mirroring the web auth surface: a centered
 * max-width column over a soft decorative background, an optional back link,
 * and either the identity card (sign-in, sign-up) or the plain editorial
 * layout the recovery and email-flow pages use on the web.
 *
 * Native behaviour stays here: safe-area padding, the keyboard avoiding view
 * and a scroll container that keeps taps working while the keyboard is open.
 */
export function AuthFrame({
  title,
  description,
  children,
  footer,
  backLabel,
  kicker,
  note,
  variant = "card",
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  backLabel?: string;
  kicker?: string;
  note?: string;
  variant?: "card" | "plain";
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const card = variant === "card";
  return (
    <View className="flex-1 overflow-hidden bg-background">
      <View accessible={false} pointerEvents="none" className="absolute inset-0 overflow-hidden">
        <View className="absolute -top-40 -right-40 size-[28rem] rounded-full bg-accent/70 opacity-60" />
        <View className="absolute -bottom-48 -left-48 size-[32rem] rounded-full bg-secondary/80 opacity-50" />
      </View>
      <View className="flex-1" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          className="flex-1"
        >
          <ScrollView
            contentContainerClassName="flex-grow justify-center px-5 py-10"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View
              className={
                card
                  ? "w-full max-w-[430px] self-center gap-5"
                  : "w-full max-w-[440px] self-center gap-8"
              }
            >
              {backLabel ? <AuthBackLink label={backLabel} /> : null}
              {card ? (
                <View className="rounded-3xl border border-border/80 bg-card p-6 shadow-surface">
                  <View className="items-center gap-4 pb-7">
                    <BrandMark size="large" className="size-12" />
                    <View className="items-center gap-1.5">
                      <Text
                        accessibilityRole="header"
                        className="text-center text-2xl font-semibold tracking-tight"
                      >
                        {title}
                      </Text>
                      <Text className="max-w-[34ch] text-center text-sm leading-6 text-muted-foreground">
                        {description}
                      </Text>
                    </View>
                  </View>
                  <View className="gap-6">{children}</View>
                  {footer ? (
                    <View className="mt-6 border-t border-border/70 pt-5">{footer}</View>
                  ) : null}
                </View>
              ) : (
                <View>
                  <View className="gap-2 pb-6">
                    {kicker ? (
                      <Text className="text-sm font-medium text-muted-foreground">{kicker}</Text>
                    ) : null}
                    <Text
                      accessibilityRole="header"
                      className="text-3xl font-semibold tracking-tight"
                    >
                      {title}
                    </Text>
                    <Text className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
                      {description}
                    </Text>
                  </View>
                  <View className="gap-6">{children}</View>
                  {footer ? (
                    <View className="mt-6 border-t border-border/70 pt-5">{footer}</View>
                  ) : null}
                </View>
              )}
              {note ? (
                <Text className="mx-auto max-w-[48ch] text-center text-xs leading-5 text-muted-foreground">
                  {note}
                </Text>
              ) : null}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </View>
  );
}
