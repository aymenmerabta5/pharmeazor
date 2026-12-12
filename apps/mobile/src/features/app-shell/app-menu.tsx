import type * as React from "react";
import { Pressable } from "react-native";
import { Menu } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { useTranslations } from "@/lib/i18n";
import { AppMenuSheet } from "./components/app-menu-sheet";
import { useAppMenu } from "./use-app-menu";

/**
 * The app menu trigger and its full-screen menu.
 *
 * The language choice, destinations and the signed-out account actions used to
 * compete for space in the bars. They now live one tap away behind a familiar
 * menu, which keeps the bars quiet and gives every entry a full-size target.
 */
export function AppMenu(): React.JSX.Element {
  const t = useTranslations("menu");
  const menu = useAppMenu();

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("open")}
        accessibilityState={{ expanded: menu.open }}
        onPress={menu.openMenu}
        className="size-11 items-center justify-center rounded-full active:bg-accent"
      >
        <MenuGlyph />
      </Pressable>
      <AppMenuSheet
        open={menu.open}
        onClose={menu.closeMenu}
        destinations={menu.destinations}
        signedIn={menu.signedIn}
        userLabel={menu.userLabel}
        signOutPending={menu.signOutPending}
        onNavigate={menu.go}
        onSignIn={() => menu.go("/auth/sign-in")}
        onSignUp={() => menu.go("/auth/sign-up")}
        onProfile={() => menu.go("/profile")}
        onSettings={() => menu.go("/settings")}
        onSignOut={menu.signOutFromMenu}
      />
    </>
  );
}

function MenuGlyph(): React.JSX.Element {
  const color = useResolveClassNames("text-foreground").color;
  return <Menu size={20} strokeWidth={1.8} color={color} />;
}
