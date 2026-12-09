"use client";
import type * as React from "react";
import { useAppShell } from "@/features/app-shell/use-app-shell";
import { PricingHeader } from "./components/pricing-header";

/**
 * The pricing header's shell workflow, isolated so the pricing shell can stay
 * a server component.
 */
export function PricingHeaderConnected(): React.JSX.Element {
  const shell = useAppShell();
  return (
    <PricingHeader
      identity={shell.identity}
      onNavigate={shell.onNavigate}
      onSignOut={shell.onSignOut}
    />
  );
}
