import * as React from "react";
import { usePathname, useRouter, type Href } from "expo-router";
import { useMeQuery } from "@/hooks/use-me";
import { useTranslations } from "@/lib/i18n";
import { useHeaderIdentity } from "./queries";
import { useSignOut } from "./use-sign-out";

export interface AppMenuDestination {
  readonly href: Href;
  readonly label: string;
  readonly current: boolean;
}

function isCurrent(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * State, destinations and navigation for the app menu.
 *
 * The menu owns disclosure, destination routing and the sign-out handoff, so
 * the composition file stays a renderer of typed actions. Public visitors get
 * only the entry points that do not require an account; the workspace rows
 * appear once one exists, and the administrator row only for an administrator,
 * which keeps the signed-out menu short and every row reachable.
 */
export function useAppMenu() {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useHeaderIdentity();
  const application = useMeQuery(Boolean(user));
  const { pending, signOut } = useSignOut();
  const header = useTranslations("header");
  const tabs = useTranslations("tabs");
  const pricing = useTranslations("pricing");
  const [open, setOpen] = React.useState(false);
  const signedIn = Boolean(user);
  const role = application.data?.user?.role;
  const isAdmin = role === "admin" || role === "superAdmin";

  const link = (href: Href, label: string): AppMenuDestination => ({
    href,
    label,
    current: isCurrent(pathname, String(href)),
  });

  // Pricing needs no account, so it sits with the primary destinations for
  // everyone, as it does in the web menu; the workspace rows stay account-only.
  const primary = signedIn
    ? [
        link("/home", tabs("home")),
        link("/assistant", tabs("assistant")),
        link("/billing", header("billing")),
        link("/pricing", pricing("eyebrow")),
      ]
    : [link("/", tabs("home")), link("/pricing", pricing("eyebrow"))];

  // Billing is the one destination for balance, plan, and payments; the
  // former wallet row duplicated the primary billing link above.
  const workspace = signedIn
    ? [
        link("/dashboard", header("dashboard")),
        link("/agent", header("agent")),
        link("/workspace", header("workspace")),
        ...(isAdmin ? [link("/admin", header("admin"))] : []),
      ]
    : [];

  const openMenu = React.useCallback(() => setOpen(true), []);
  const closeMenu = React.useCallback(() => setOpen(false), []);
  const go = React.useCallback(
    (href: Href) => {
      setOpen(false);
      router.push(href);
    },
    [router],
  );
  const signOutFromMenu = React.useCallback(() => {
    setOpen(false);
    void signOut();
  }, [signOut]);

  return {
    open,
    openMenu,
    closeMenu,
    go,
    signOutFromMenu,
    signOutPending: pending,
    signedIn,
    userLabel: user?.name?.trim() || user?.email || null,
    destinations: { primary, workspace },
  };
}
