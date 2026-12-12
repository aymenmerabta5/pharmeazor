import type * as React from "react";
import { Bot, House, User, Wallet } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";

export type TabIconName = "home" | "assistant" | "wallet" | "profile";

const ICONS = {
  home: House,
  assistant: Bot,
  wallet: Wallet,
  profile: User,
} as const;

/**
 * The bottom-tab glyphs.
 *
 * The same Lucide set the web navigation uses, so a destination keeps one
 * identity across surfaces. The tint follows the active tab and the light
 * stroke stays legible at 22 px.
 */
export function TabIcon({
  name,
  active,
}: {
  name: TabIconName;
  active: boolean;
}): React.JSX.Element {
  const color = useResolveClassNames(active ? "text-primary" : "text-muted-foreground").color;
  const Icon = ICONS[name];
  return <Icon size={22} strokeWidth={1.75} color={color} />;
}
