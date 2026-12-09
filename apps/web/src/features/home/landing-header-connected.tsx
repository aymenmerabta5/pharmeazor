"use client";
import type * as React from "react";
import { useAppShell } from "@/features/app-shell/use-app-shell";
import { LandingHeader } from "./components/landing-header";

/**
 * The header's shell workflow, isolated to the smallest possible client
 * boundary so the landing page itself stays a server component.
 */
export function LandingHeaderConnected(): React.JSX.Element {
  const shell = useAppShell();
  return (
    <LandingHeader
      identity={shell.identity}
      onNavigate={shell.onNavigate}
      onSignOut={shell.onSignOut}
    />
  );
}
