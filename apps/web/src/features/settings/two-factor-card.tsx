"use client";
import type * as React from "react";
import { useCopy } from "@/hooks/use-copy";
import { useTwoFactorSettings } from "./use-two-factor-settings";
import { TwoFactorView } from "./components/two-factor-view";
export function TwoFactorCard(): React.JSX.Element {
  const model = useTwoFactorSettings();
  // Clipboard access is shared infrastructure; the card owns it and the view
  // receives the ready-made control state.
  const { copy, copied } = useCopy();
  return <TwoFactorView model={model} copy={copy} copied={copied} />;
}
