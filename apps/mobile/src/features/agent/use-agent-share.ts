import * as React from "react";
import { useCopy } from "@/hooks/use-copy";
import { toast } from "@/lib/toast";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import {
  absoluteShareUrl,
  AgentShareRequestError,
  createAgentConversationShare,
  listAgentConversationShares,
  revokeAgentConversationShare,
  revokeAllAgentConversationShares,
} from "./mutations";
import {
  shareTranscript,
  type AgentShareSummary,
  type AgentShareTranscriptEntry,
  type ChatMessage,
} from "./model";

export interface AgentShareNotice {
  readonly kind: "success" | "error";
  readonly message: string;
}

const SHARE_SANITIZATION_UNAVAILABLE_CODES = new Set([
  "share_sanitization_unavailable",
  "sanitization_unavailable",
  "fork_sanitization_unavailable",
]);

function isShareSanitizationUnavailable(error: unknown): boolean {
  return (
    error instanceof AgentShareRequestError && SHARE_SANITIZATION_UNAVAILABLE_CODES.has(error.code)
  );
}

/**
 * Owns the mobile share workflow: the snapshot request, the link manager and
 * revocation.
 *
 * The public page is a browser surface; the app shares the same link and keeps
 * management in place, so no route leaves the app for a task the app can do.
 */
export function useAgentShare(input: {
  readonly eveSessionId: string | null;
  readonly messages: readonly ChatMessage[];
}) {
  const t = useSurfaceTranslations("agent");
  const locale = useSurfaceLocale();
  // This hook toasts its own outcome-specific messages below.
  const { copy } = useCopy({ successMessage: null, errorMessage: null });
  const [open, setOpen] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  // A public link is created only after the person reviews this snapshot, so
  // it is computed when they press Share, not on every streamed token.
  const [preview, setPreview] = React.useState<readonly AgentShareTranscriptEntry[] | null>(null);
  const messages = React.useRef(input.messages);
  messages.current = input.messages;
  const [shares, setShares] = React.useState<readonly AgentShareSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<AgentShareNotice | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [deletingAll, setDeletingAll] = React.useState(false);
  const controller = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => controller.current?.abort(), []);

  const refresh = React.useCallback(async () => {
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    setLoading(true);
    setError(null);
    try {
      const next = await listAgentConversationShares(active.signal);
      if (!active.signal.aborted) setShares(next);
    } catch (loadError) {
      if (!active.signal.aborted) {
        setError(
          loadError instanceof AgentShareRequestError && loadError.status === 401
            ? t("signInDescription")
            : t("sharedLinkLoadFailed"),
        );
      }
    } finally {
      if (!active.signal.aborted) setLoading(false);
    }
  }, [t]);

  const openManager = React.useCallback(() => {
    setOpen(true);
    void refresh();
  }, [refresh]);

  const closeManager = React.useCallback(() => {
    controller.current?.abort();
    setOpen(false);
    setError(null);
  }, []);

  const copyShare = React.useCallback(
    async (share: AgentShareSummary) => {
      const copied = await copy(absoluteShareUrl(share));
      if (copied) toast.success(t("sharedLinkCopied"));
      else toast.error(t("sharedLinkCopyFailed"));
      setNotice({
        kind: copied ? "success" : "error",
        message: copied ? t("sharedLinkCopied") : t("sharedLinkCopyFailed"),
      });
    },
    [copy, t],
  );

  /** Build the preview; nothing leaves the device until the person confirms. */
  const requestShare = React.useCallback(() => {
    if (!input.eveSessionId || sharing) return;
    const transcript = shareTranscript(messages.current, locale);
    if (transcript.length === 0) {
      toast.error(t("shareFailed"));
      setNotice({ kind: "error", message: t("shareFailed") });
      return;
    }
    setNotice(null);
    setPreview(transcript);
  }, [input.eveSessionId, locale, sharing, t]);

  const cancelShare = React.useCallback(() => setPreview(null), []);

  const share = React.useCallback(async () => {
    if (!input.eveSessionId || sharing || !preview) return;
    setSharing(true);
    setNotice(null);
    try {
      const created = await createAgentConversationShare({
        eveSessionId: input.eveSessionId,
        transcript: [...preview],
      });
      setShares((previous) => [created, ...previous.filter((entry) => entry.id !== created.id)]);
      // Copying is a convenience. The link is still listed in the manager when
      // the clipboard is unavailable, so failure never hides the share.
      await copy(absoluteShareUrl(created));
      setPreview(null);
      toast.success(t("shareCreated"), {
        action: { label: t("manageLinks"), onPress: openManager },
      });
      setNotice({ kind: "success", message: t("shareCreated") });
    } catch (shareError) {
      const message = isShareSanitizationUnavailable(shareError)
        ? t("shareSanitizationUnavailable")
        : shareError instanceof AgentShareRequestError && shareError.status === 401
          ? t("signInDescription")
          : t("shareFailed");
      toast.error(message);
      setNotice({ kind: "error", message });
    } finally {
      setSharing(false);
    }
  }, [copy, input.eveSessionId, openManager, preview, sharing, t]);

  const deleteShare = React.useCallback(
    async (shareId: string) => {
      if (deletingId || deletingAll) return;
      setDeletingId(shareId);
      try {
        await revokeAgentConversationShare(shareId);
        setShares((previous) => previous.filter((entry) => entry.id !== shareId));
      } catch {
        setError(t("sharedLinkLoadFailed"));
      } finally {
        setDeletingId(null);
      }
    },
    [deletingAll, deletingId, t],
  );

  const deleteAll = React.useCallback(async () => {
    if (deletingAll || deletingId || shares.length === 0) return;
    setDeletingAll(true);
    try {
      await revokeAllAgentConversationShares();
      setShares([]);
    } catch {
      setError(t("sharedLinkLoadFailed"));
    } finally {
      setDeletingAll(false);
    }
  }, [deletingAll, deletingId, shares.length, t]);

  return {
    canShare:
      input.eveSessionId !== null &&
      !sharing &&
      input.messages.some((message) => message.text.trim().length > 0),
    sharing,
    share,
    requestShare,
    cancelShare,
    preview,
    notice,
    dismissNotice: () => setNotice(null),
    open,
    openManager,
    closeManager,
    shares,
    loading,
    error,
    refresh,
    deletingId,
    deletingAll,
    deleteShare,
    deleteAll,
    copyShare,
  };
}

export type AgentShare = ReturnType<typeof useAgentShare>;
