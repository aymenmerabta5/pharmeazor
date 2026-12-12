import type * as React from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

export interface WorkspaceReadRecovery {
  readonly pending: boolean;
  readonly retry: () => void;
}

/**
 * A failed workspace read.
 *
 * A recoverable read (the organization list) gets its own message and a retry
 * button; every other failure keeps the generic operation error.
 */
export function WorkspaceError({
  error,
  recovery,
}: {
  error: unknown;
  recovery?: WorkspaceReadRecovery | null;
}): React.JSX.Element | null {
  const t = useTranslations("workspace");
  if (!error) return null;
  return (
    <Alert variant="destructive" accessibilityRole="alert">
      <AlertDescription>
        {recovery ? t("organizationsReadErrorDescription") : t("operationError")}
      </AlertDescription>
      {recovery ? (
        <Button variant="outline" size="sm" disabled={recovery.pending} onPress={recovery.retry}>
          <Text>{t("retry")}</Text>
        </Button>
      ) : null}
    </Alert>
  );
}
