"use client";
import * as React from "react";
import { toast } from "sonner";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import {
  AgentShareRequestError,
  createAgentConversationShare,
  listAgentConversationShares,
  revokeAgentConversationShare,
  revokeAllAgentConversationShares,
} from "./mutations";
import {
  shareTranscript,
  type AgentMessageLike,
  type AgentShareSummary,
  type AgentShareTranscriptEntry,
} from "./model";

function absoluteShareUrl(share: AgentShareSummary): string {
  try {
    return new URL(
      share.url || `/share/${encodeURIComponent(share.token)}`,
      window.location.origin,
    ).toString();
  } catch {
    return `/share/${encodeURIComponent(share.token)}`;
  }
}

const SHARE_SANITIZATION_UNAVAILABLE_CODES = new Set([
  "share_sanitization_unavailable",
  "sanitization_unavailable",
  "fork_sanitization_unavailable",
]);

function shareFailureKey(
  error: unknown,
): "requestError" | "shareFailed" | "shareSanitizationUnavailable" {
  if (
    error instanceof AgentShareRequestError &&
    SHARE_SANITIZATION_UNAVAILABLE_CODES.has(error.code)
  ) {
    return "shareSanitizationUnavailable";
  }
  return error instanceof AgentShareRequestError && error.status < 500
    ? "requestError"
    : "shareFailed";
}

/**
 * Owns the share workflow: the snapshot request, the public link, the link
 * manager, revocation, and clipboard feedback.
 *
 * The transcript is built from what the transcript already renders, so the
 * public page cannot show a message the owner never saw. A blocked answer is
 * withheld in the chat, so its share entry carries the withheld placeholder
 * instead of the raw answer text.
 */
export function useAgentShare(input: {
  readonly eveSessionId: string | null;
  readonly messages: readonly AgentMessageLike[];
}) {
  const t = useSurfaceTranslations("agent");
  const locale = useSurfaceLocale();
  const [open, setOpen] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  // A snapshot is the only thing a link can carry, so the button stays disabled
  // while the conversation has nothing shareable to send.
  const transcript = React.useMemo(
    () => shareTranscript(input.messages, locale),
    [input.messages, locale],
  );
  const [shares, setShares] = React.useState<readonly AgentShareSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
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

  const copy = React.useCallback(
    async (share: AgentShareSummary) => {
      try {
        await navigator.clipboard.writeText(absoluteShareUrl(share));
        toast.success(t("sharedLinkCopied"));
      } catch {
        toast.error(t("sharedLinkCopyFailed"));
      }
    },
    [t],
  );

  const share = React.useCallback(async () => {
    if (!input.eveSessionId || sharing) return;
    const snapshot: readonly AgentShareTranscriptEntry[] = transcript;
    if (snapshot.length === 0) {
      toast.error(t("shareFailed"));
      return;
    }
    setSharing(true);
    try {
      const created = await createAgentConversationShare({
        eveSessionId: input.eveSessionId,
        transcript: snapshot,
      });
      setShares((previous) => [created, ...previous.filter((entry) => entry.id !== created.id)]);
      // Copying is a convenience. The link is still listed in the manager when
      // the clipboard is unavailable, so failure never hides the share.
      await navigator.clipboard.writeText(absoluteShareUrl(created)).catch(() => undefined);
      toast.success(t("shareCreated"), {
        action: { label: t("manageLinks"), onClick: openManager },
      });
    } catch (shareError) {
      toast.error(t(shareFailureKey(shareError)));
    } finally {
      setSharing(false);
    }
  }, [input.eveSessionId, openManager, sharing, t, transcript]);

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
    canShare: input.eveSessionId !== null && transcript.length > 0 && !sharing,
    sharing,
    share,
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
    copy,
  };
}
