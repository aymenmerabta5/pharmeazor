"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentShareSummary } from "../model";

/** Revocation confirmations, kept apart from the list they act on. */
export function AgentShareDeleteDialogs({
  pendingDelete,
  onPendingDeleteChange,
  confirmAll,
  onConfirmAllChange,
  onDelete,
  onDeleteAll,
}: {
  pendingDelete: AgentShareSummary | null;
  onPendingDeleteChange(share: AgentShareSummary | null): void;
  confirmAll: boolean;
  onConfirmAllChange(open: boolean): void;
  onDelete(shareId: string): void;
  onDeleteAll(): void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <>
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) onPendingDeleteChange(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("sharedLinkDeleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("sharedLinkDeleteDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("sharedLinksCancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                const entry = pendingDelete;
                onPendingDeleteChange(null);
                if (entry) onDelete(entry.id);
              }}
            >
              {t("sharedLinkDelete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmAll} onOpenChange={onConfirmAllChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("sharedLinkDeleteAllTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("sharedLinkDeleteAllDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("sharedLinksCancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                onConfirmAllChange(false);
                onDeleteAll();
              }}
            >
              {t("sharedLinkDeleteAll")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
