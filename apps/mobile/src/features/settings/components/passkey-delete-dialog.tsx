"use client";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";

/**
 * The confirmation before a passkey is deleted. The row owns the open state
 * and the removal; this only presents the choice.
 */
export function PasskeyDeleteDialog({
  open,
  onOpenChange,
  pending,
  passkeyName,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  passkeyName: string;
  onConfirm: () => void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const common = useSurfaceTranslations("common");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent accessibilityLabel={t("passkeys.delete")} className="gap-4">
        <DialogHeader>
          <DialogTitle>{t("passkeys.delete")}</DialogTitle>
          <DialogDescription>{passkeyName}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="destructive" disabled={pending} onPress={onConfirm}>
            <Text>{t("passkeys.delete")}</Text>
          </Button>
          <Button variant="outline" disabled={pending} onPress={() => onOpenChange(false)}>
            <Text>{common("cancel")}</Text>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
