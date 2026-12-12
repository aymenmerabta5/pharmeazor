"use client";
import type * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useSurfaceTranslations } from "@/lib/translations";
import { agentErrorMessageKey } from "../model";

/**
 * A failed request, explained in the reader's language.
 *
 * Eve's raw message is transport detail: the known codes become a localized
 * sentence, and the technical text stays available behind a disclosure for a
 * bug report.
 */
export function AgentErrorAlert({
  error,
  className,
}: {
  error: unknown;
  className?: string;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const errorT = useSurfaceTranslations("errors");
  return (
    <Alert variant="destructive" className={className}>
      <AlertTitle>{t(agentErrorMessageKey(error))}</AlertTitle>
      <AlertDescription>
        <details className="w-full">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {errorT("errorLabel")}
          </summary>
          <p className="mt-1 break-all font-mono text-[0.6875rem] leading-5">{String(error)}</p>
        </details>
      </AlertDescription>
    </Alert>
  );
}
