import type * as React from "react";
import { View } from "react-native";
import { usePlatformI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const chevronRotation = {
  ltr: { closed: "rotate-45", open: "rotate-[225deg]" },
  rtl: { closed: "-rotate-45", open: "rotate-[135deg]" },
} as const;

/**
 * The disclosure marker shared by the menu's preference sections.
 *
 * A chevron drawn from two borders keeps the menu free of an icon dependency,
 * and the rotation map is flipped for RTL so "open" always points the same way
 * relative to the reading direction.
 */
export function MenuChevron({ open }: { open: boolean }): React.JSX.Element {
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
