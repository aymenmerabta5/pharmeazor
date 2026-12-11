import * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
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

export interface AdminUserCardProps {
  user: AdminUser;
  pending: boolean;
  operations: AdminOperations;
}

type Confirmation = "role" | "ban";

export const AdminUserCard = React.memo(function AdminUserCard({
  user,
  pending,
  operations,
}: AdminUserCardProps): React.JSX.Element {
  const t = useTranslations("adminUsers");
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [confirmation, setConfirmation] = React.useState<Confirmation | null>(null);
  const isAdmin = user.role === "admin" || user.role === "superAdmin";
  const roleLabel = isAdmin ? t("roles.admin") : t("roles.user");
  const nextRoleLabel = user.role === "admin" ? t("roles.user") : t("roles.admin");
  const displayName = user.name ?? t("native.unnamedUser");
  const changingRole = confirmation === "role";
  const confirmationTitle = changingRole
    ? t(user.role === "admin" ? "dialogs.removeTitle" : "dialogs.grantTitle")
    : t(user.banned ? "dialogs.restoreTitle" : "dialogs.suspendTitle");
  const confirmationDescription = changingRole
    ? t("dialogs.roleDescription", { email: user.email, role: nextRoleLabel })
    : t(user.banned ? "dialogs.restoreDescription" : "dialogs.suspendDescription", {
        email: user.email,
        role: roleLabel,
      });
  const confirmLabel = changingRole
    ? t("dialogs.confirmRole")
    : t(user.banned ? "dialogs.restoreAccount" : "dialogs.suspendAccount");
  const actionPending = changingRole ? operations.rolePending : operations.banPending;

  function choose(next: Confirmation): void {
    setMenuOpen(false);
    setConfirmation(next);
  }
  async function confirmAction(): Promise<void> {
    if (!confirmation) return;
    const action =
      confirmation === "role" ? operations.changeRole(user) : operations.toggleBan(user);
    await action;
    setConfirmation(null);
  }

  return (
    <View className="gap-3 rounded-2xl border border-border/80 bg-card p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-sm font-medium" numberOfLines={1}>
            {displayName}
          </Text>
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {user.email}
          </Text>
        </View>
        <View className="flex-row flex-wrap items-center justify-end gap-2">
          <Badge variant="secondary">
            <Text>{roleLabel}</Text>
          </Badge>
          <Badge variant={user.banned ? "destructive" : "outline"}>
            <Text>{user.banned ? t("status.suspended") : t("status.active")}</Text>
          </Badge>
        </View>
      </View>
      <View className="flex-row justify-end">
        <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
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
                onPress={() => choose("role")}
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
                onPress={() => choose("ban")}
              >
                <Text className={user.banned ? undefined : "text-destructive"}>
                  {operations.banPending
                    ? t("actions.updating")
                    : t(user.banned ? "actions.restore" : "actions.suspend")}
                </Text>
              </Button>
            </View>
            <View className="flex-row justify-end">
              <Button variant="outline" size="sm" onPress={() => setMenuOpen(false)}>
                <Text>{t("dialogs.cancel")}</Text>
              </Button>
            </View>
          </DialogContent>
        </Dialog>
      </View>

      <Dialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirmation(null);
        }}
      >
        <DialogContent accessibilityLabel={confirmationTitle} className="gap-4">
          <DialogHeader>
            <DialogTitle>{confirmationTitle}</DialogTitle>
            <DialogDescription>{confirmationDescription}</DialogDescription>
          </DialogHeader>
          <View className="flex-col gap-2">
            <Button
              variant={!changingRole && !user.banned ? "destructive" : "default"}
              isLoading={actionPending}
              disabled={pending}
              onPress={() => void confirmAction()}
            >
              <Text>{actionPending ? t("dialogs.saving") : confirmLabel}</Text>
            </Button>
            <Button variant="outline" disabled={pending} onPress={() => setConfirmation(null)}>
              <Text>{t("dialogs.cancel")}</Text>
            </Button>
          </View>
        </DialogContent>
      </Dialog>
    </View>
  );
});
