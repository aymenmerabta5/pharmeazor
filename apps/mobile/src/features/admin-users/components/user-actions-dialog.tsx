import * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { AdminUser } from "../model";
import type { AdminOperations } from "../use-admin-operations";

export type AdminUserConfirmation = "role" | "ban";

/** The per-user action menu: promote or demote, suspend or restore. */
export function UserActionsDialog({
  user,
  pending,
  operations,
  open,
  onOpenChange,
  onChoose,
}: {
  user: AdminUser;
  pending: boolean;
  operations: AdminOperations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (next: AdminUserConfirmation) => void;
}): React.JSX.Element {
  const t = useTranslations("adminUsers");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        accessibilityLabel={t("table.actions")}
        className="size-11 rounded-full border border-border"
      >
        <Text className="text-lg font-bold tracking-widest">•••</Text>
      </DialogTrigger>
      <DialogContent accessibilityLabel={t("table.actions")} className="gap-4">
        <DialogHeader>
          <DialogTitle>{t("table.actions")}</DialogTitle>
          <DialogDescription>{user.name ?? user.email}</DialogDescription>
        </DialogHeader>
        <Separator />
        <View className="gap-1">
          <Button
            variant="ghost"
            className="justify-start"
            disabled={pending}
            onPress={() => onChoose("role")}
          >
            <Text>
              {operations.rolePending
                ? t("actions.updating")
                : t(user.role === "admin" ? "actions.demote" : "actions.promote")}
            </Text>
          </Button>
          <Button
            variant="ghost"
            className="justify-start"
            disabled={pending}
            onPress={() => onChoose("ban")}
          >
            <Text className={user.banned ? undefined : "text-destructive"}>
              {operations.banPending
                ? t("actions.updating")
                : t(user.banned ? "actions.restore" : "actions.suspend")}
            </Text>
          </Button>
        </View>
        <View className="flex-row justify-end">
          <Button variant="outline" size="sm" onPress={() => onOpenChange(false)}>
            <Text>{t("dialogs.cancel")}</Text>
          </Button>
        </View>
      </DialogContent>
    </Dialog>
  );
}
