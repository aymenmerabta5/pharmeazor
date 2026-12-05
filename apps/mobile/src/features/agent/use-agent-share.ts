import * as React from "react";
import { useCopy } from "@/hooks/use-copy";
import { useSurfaceTranslations } from "@/lib/translations";
import {
  absoluteShareUrl,
  AgentShareRequestError,
  createAgentConversationShare,
  listAgentConversationShares,
  revokeAgentConversationShare,
  revokeAllAgentConversationShares,
} from "./mutations";
import { shareTranscript, type AgentShareSummary, type ChatMessage } from "./model";

export interface AgentShareNotice {
  readonly kind: "success" | "error";
  readonly message: string;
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
  const { copy } = useCopy();
  const [open, setOpen] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  // A snapshot is the only thing a link can carry, so the button stays disabled
  // while the conversation has nothing shareable to send.
  const transcript = React.useMemo(() => shareTranscript(input.messages), [input.messages]);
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
      setNotice({
        kind: copied ? "success" : "error",
        message: copied ? t("sharedLinkCopied") : t("sharedLinkCopyFailed"),
      });
    },
    [copy, t],
  );

  const share = React.useCallback(async () => {
    if (!input.eveSessionId || sharing) return;
    if (transcript.length === 0) {
      setNotice({ kind: "error", message: t("shareFailed") });
      return;
    }
    setSharing(true);
    setNotice(null);
    try {
      const created = await createAgentConversationShare({
        eveSessionId: input.eveSessionId,
        transcript,
      });
      setShares((previous) => [created, ...previous.filter((entry) => entry.id !== created.id)]);
      // Copying is a convenience. The link is still listed in the manager when
      // the clipboard is unavailable, so failure never hides the share.
      await copy(absoluteShareUrl(created));
      setNotice({ kind: "success", message: t("shareCreated") });
    } catch (shareError) {
      setNotice({
        kind: "error",
        message:
          shareError instanceof AgentShareRequestError && shareError.status === 401
            ? t("signInDescription")
            : t("shareFailed"),
      });
    } finally {
      setSharing(false);
    }
  }, [copy, input.eveSessionId, sharing, t, transcript]);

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
