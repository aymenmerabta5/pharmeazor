import * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { AdminUser } from "../model";
import type { AdminOperations } from "../use-admin-operations";

export interface AdminUserCardProps {
  user: AdminUser;
  pending: boolean;
  operations: AdminOperations;
}

export const AdminUserCard = React.memo(function AdminUserCard({
  user,
  pending,
  operations,
}: AdminUserCardProps): React.JSX.Element {
  const t = useTranslations("adminUsers");
  const [open, setOpen] = React.useState(false);
  const roleLabel =
    user.role === "admin" || user.role === "superAdmin" ? t("roles.admin") : t("roles.user");
  async function run(action: () => Promise<boolean>): Promise<void> {
    setOpen(false);
    await action();
  }
  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="font-semibold">{user.name ?? t("native.unnamedUser")}</Text>
          <Text className="text-sm text-muted-foreground">{user.email}</Text>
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
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger
            accessibilityLabel={t("table.actions")}
            className="rounded-lg border border-border px-3"
          >
            <Text className="text-lg font-bold tracking-widest">•••</Text>
          </DialogTrigger>
          <DialogContent accessibilityLabel={t("table.actions")}>
            <DialogHeader>
              <DialogTitle>{t("table.actions")}</DialogTitle>
              <DialogDescription>{user.name ?? user.email}</DialogDescription>
            </DialogHeader>
            <View className="gap-2 py-2">
              <Button
                variant="outline"
                disabled={pending}
                onPress={() => void run(() => operations.changeRole(user))}
              >
                <Text>{user.role === "admin" ? t("native.makeUser") : t("actions.promote")}</Text>
              </Button>
              <Button
                variant={user.banned ? "outline" : "destructive"}
                disabled={pending}
                onPress={() => void run(() => operations.toggleBan(user))}
              >
                <Text>{user.banned ? t("actions.restore") : t("actions.suspend")}</Text>
              </Button>
            </View>
            <DialogFooter>
              <Button variant="ghost" onPress={() => setOpen(false)}>
                <Text>{t("dialogs.cancel")}</Text>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </View>
    </View>
  );
});
