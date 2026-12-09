import { useCallback, useMemo, useState } from "react";
import { useAdminMutations } from "./mutations";
import type { AdminCreateValues, AdminUser } from "./model";
import { useTranslations } from "@/lib/i18n";
export function useAdminOperations() {
  const t = useTranslations("adminUsers");
  const mutations = useAdminMutations();
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (operation: () => Promise<unknown>): Promise<boolean> => {
      setError(null);
      try {
        await operation();
        return true;
      } catch {
        setError(t("native.operationError"));
        return false;
      }
    },
    [t],
  );
  const { createUser, changeRole: changeRoleMutation, setBanned } = mutations;
  const create = useCallback(
    (value: AdminCreateValues) =>
      run(() =>
        createUser.mutateAsync({
          ...value,
          name: value.name.trim(),
          email: value.email.trim(),
        }),
      ),
    [createUser, run],
  );
  const changeRole = useCallback(
    (user: AdminUser) =>
      run(() =>
        changeRoleMutation.mutateAsync({
          userId: user.id,
          role: user.role === "admin" ? "user" : "admin",
        }),
      ),
    [changeRoleMutation, run],
  );
  const toggleBan = useCallback(
    (user: AdminUser) =>
      run(() =>
        setBanned.mutateAsync({
          userId: user.id,
          banned: !user.banned,
          reason: user.banned ? undefined : t("native.suspensionReason"),
        }),
      ),
    [run, setBanned, t],
  );
  const pending = createUser.isPending || changeRoleMutation.isPending || setBanned.isPending;
  return useMemo(
    () => ({ error, pending, create, changeRole, toggleBan }),
    [changeRole, create, error, pending, toggleBan],
  );
}
export type AdminOperations = ReturnType<typeof useAdminOperations>;
