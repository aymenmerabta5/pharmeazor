"use client";
import type * as React from "react";
import { ShieldAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentEvidence } from "../evidence";

/**
 * The visible block on an answer that is not grounded.
 *
 * The harness already rejects an answer that cites a passage it never
 * retrieved, and the reasoning path refuses numbers its evidence lacks. This
 * banner is the same rule for the corpus answer a reader is looking at: when a
 * citation is unknown or a number appears in no retrieved passage, the answer
 * is not presented as verified - the caller withholds its body entirely. It
 * never silently drops the finding, because a reader who cannot see the defect
 * cannot judge why the answer was withheld.
 */
export function AgentGroundingBanner({
  evidence,
}: {
  evidence: AgentEvidence;
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  const unknown = evidence.unknownCitations;
  const numbers = evidence.unsupportedNumbers;
  if (unknown.length === 0 && numbers.length === 0) return null;

  return (
    <Alert variant="destructive" className="mb-4">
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
