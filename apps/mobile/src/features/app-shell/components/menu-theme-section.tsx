import * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { useThemePreference } from "@/lib/theme-preference";
import { cn } from "@/lib/utils";
import type { ThemePreference } from "@/lib/theme-preference-model";

/**
 * Appearance rows for the app menu.
 *
 * It mirrors the language section: one row showing the choice in force, which
 * opens the three options on tap. The options are the same light/dark/system
 * set the web header offers.
 */
export function MenuThemeSection(): React.JSX.Element {
  const { preference, setPreference } = useThemePreference();
  const t = useTranslations("theme");
  const settings = useTranslations("settings");
  const [open, setOpen] = React.useState(false);

  const options: readonly { value: ThemePreference; label: string }[] = [
    { value: "light", label: t("light") },
    { value: "dark", label: t("dark") },
    { value: "system", label: t("system") },
  ];
  const active = options.find((option) => option.value === preference) ?? options[2];

  return (
    <View className="border-t border-border pt-4">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={settings("appearanceTitle")}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        className="min-h-12 flex-row items-center justify-between gap-3 rounded-lg px-1 active:opacity-60"
      >
        <Text className="text-xl leading-7 tracking-tight text-foreground">
          {settings("appearanceTitle")}
        </Text>
        <View className="flex-row items-center gap-2">
          <Text className="text-base text-muted-foreground">{active.label}</Text>
          <Chevron open={open} />
        </View>
      </Pressable>

      {open ? (
        <View accessibilityRole="radiogroup" className="ps-4 pt-1">
          {options.map((option) => {
            const selected = option.value === preference;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (!selected) setPreference(option.value);
                  setOpen(false);
                }}
                className="min-h-11 justify-center rounded-lg px-1 active:opacity-60"
              >
                <Text
                  className={cn(
                    "text-lg leading-7 tracking-tight",
                    selected ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const chevronRotation = {
  ltr: { closed: "rotate-45", open: "rotate-[225deg]" },
  rtl: { closed: "-rotate-45", open: "rotate-[135deg]" },
} as const;

function Chevron({ open }: { open: boolean }): React.JSX.Element {
  const { direction } = usePlatformI18n();
  const rotation = chevronRotation[direction === "rtl" ? "rtl" : "ltr"];
  return (
    <View
      accessible={false}
      className={cn(
        "size-2 border-b-2 border-e-2 border-muted-foreground",
        open ? rotation.open : rotation.closed,
      )}
    />
  );
}
