"use client";
import type * as React from "react";
import { useSurfaceTranslations } from "@/lib/translations";

/** The standing reminder that the assistant did not assess this patient. */
export function AgentLimitNotice(): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return <p className="text-xs leading-5 text-muted-foreground">{t("patientContextNote")}</p>;
}
