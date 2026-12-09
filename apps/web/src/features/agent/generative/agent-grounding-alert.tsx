"use client";
import type * as React from "react";
import { ShieldAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useSurfaceTranslations } from "@/lib/translations";

/**
 * The block on an answer that cites a passage the search never returned, or
 * states a number no retrieved passage contains.
 *
 * It is a presentation of the shared validation result, never a second
 * validator: the values come from the evidence projection.
 */
export function AgentGroundingAlert({
  props,
}: {
  props: { unknownCitations: readonly string[]; unsupportedNumbers: readonly string[] };
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  const unknown = props.unknownCitations;
  const numbers = props.unsupportedNumbers;
  if (unknown.length === 0 && numbers.length === 0) return null;

  return (
    <Alert variant="destructive">
      <ShieldAlert aria-hidden />
      <AlertTitle>{t("groundingBlockedTitle")}</AlertTitle>
      <AlertDescription className="text-xs">
        {unknown.length > 0 ? (
          <p dir="auto">{t("groundingUnknownCitations", { values: unknown.join(", ") })}</p>
        ) : null}
        {numbers.length > 0 ? (
          <p dir="auto">{t("groundingUnsupportedNumbers", { values: numbers.join(", ") })}</p>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
