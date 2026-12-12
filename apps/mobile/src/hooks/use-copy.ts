import * as React from "react";
import * as Clipboard from "expo-clipboard";
import type { UseCopyReturn } from "@repo/kernel";
import { useTranslations } from "@/lib/i18n";
import { toast } from "@/lib/toast";

export interface UseCopyOptions {
  /**
   * Localized error toast text. `undefined` falls back to the common
   * copy-failed string (the web hook's behaviour); `null` silences the
   * toast because the caller reports the failure itself.
   */
  errorMessage?: string | null;
  /**
   * Localized success toast text. `undefined` falls back to the common
   * copied-to-clipboard string; `null` silences the toast.
   */
  successMessage?: string | null;
}

/**
 * Clipboard copy with the web hook's observable behaviour: `copied` flips
 * back after two seconds, a failure is retained as `error`, and both
 * outcomes toast (Sonner on web, the native toast stack here). Callers
 * that own more specific copy (answer vs. shared link) pass their
 * localized messages, or `null` to toast those outcomes themselves.
 */
export function useCopy(options?: UseCopyOptions): UseCopyReturn {
  const common = useTranslations("common");
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const resetTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const messages = React.useRef(options);
  messages.current = options;

  React.useEffect(
    () => () => {
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    },
    [],
  );

  const copy = React.useCallback(
    async (text: string): Promise<boolean> => {
      setError(null);
      try {
        await Clipboard.setStringAsync(text);
        setCopied(true);
        const successMessage =
          messages.current?.successMessage === undefined
            ? common("copiedToClipboard")
            : messages.current.successMessage;
        if (successMessage) toast.success(successMessage);
        if (resetTimer.current !== null) clearTimeout(resetTimer.current);
        resetTimer.current = setTimeout(() => {
          setCopied(false);
        }, 2000);
        return true;
      } catch (e) {
        setError(e instanceof Error && e.message ? e.message : common("error"));
        const errorMessage =
          messages.current?.errorMessage === undefined
            ? common("copyFailed")
            : messages.current.errorMessage;
        if (errorMessage) toast.error(errorMessage);
        return false;
      }
    },
    [common],
  );

  return { copy, copied, error };
}
