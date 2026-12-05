"use client";
import * as React from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import type { AgentShareSummary } from "../model";
import type { useAgentShare } from "../use-agent-share";
import { AgentShareDeleteDialogs } from "./agent-share-delete-dialogs";
import { AgentShareTable } from "./agent-share-table";

/**
 * The shared-link manager.
 *
 * A snapshot never changes after it is shared, so the table describes the link,
 * not the live conversation. Deleting revokes the link without touching the
 * conversation it came from.
 */
export function AgentShareDialog({
  share,
}: {
  share: ReturnType<typeof useAgentShare>;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const locale = useSurfaceLocale();
  const [pendingDelete, setPendingDelete] = React.useState<AgentShareSummary | null>(null);
  const [confirmAll, setConfirmAll] = React.useState(false);
  const formatDate = React.useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }),
    [locale],
  );
  const deleting = share.deletingId !== null || share.deletingAll;
  return (
    <>
      <Dialog
        open={share.open}
        onOpenChange={(open) => {
          if (open) share.openManager();
          else share.closeManager();
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("sharedLinksTitle")}</DialogTitle>
            <DialogDescription>{t("sharedLinksDescription")}</DialogDescription>
          </DialogHeader>
          {share.error ? (
            <Alert variant="destructive">
              <AlertDescription>{share.error}</AlertDescription>
            </Alert>
          ) : null}
          {share.loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              {t("loadingAccount")}
            </div>
          ) : share.shares.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-6 py-10 text-center">
              <p className="text-sm font-medium">{t("sharedLinksEmpty")}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("sharedLinksEmptyDescription")}
              </p>
            </div>
          ) : (
            <AgentShareTable
              shares={share.shares}
              formatDate={formatDate}
              deleting={deleting}
              deletingId={share.deletingId}
              onCopy={(entry) => void share.copy(entry)}
              onDelete={setPendingDelete}
            />
          )}
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={share.shares.length === 0 || deleting}
              onClick={() => setConfirmAll(true)}
            >
              {t("sharedLinkDeleteAll")}
            </Button>
            <Button type="button" variant="outline" onClick={share.closeManager}>
              {t("sharedLinksClose")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AgentShareDeleteDialogs
        pendingDelete={pendingDelete}
        onPendingDeleteChange={setPendingDelete}
        confirmAll={confirmAll}
        onConfirmAllChange={setConfirmAll}
        onDelete={(shareId) => void share.deleteShare(shareId)}
        onDeleteAll={() => void share.deleteAll()}
      />
    </>
  );
}
