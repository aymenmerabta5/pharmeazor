import { useCallback, useMemo, useState } from "react";
import { useAdminMutations } from "./mutations";
import type { AdminCreateValues, AdminUser } from "./model";
import { useTranslations } from "@/lib/i18n";

export type AdminOperationSource = "create" | "update";

export interface AdminOperationError {
  message: string;
  source: AdminOperationSource;
}

export function useAdminOperations() {
  const t = useTranslations("adminUsers");
  const mutations = useAdminMutations();
  const [error, setError] = useState<AdminOperationError | null>(null);
  const run = useCallback(
    async (source: AdminOperationSource, operation: () => Promise<unknown>): Promise<boolean> => {
      setError(null);
      try {
        await operation();
        return true;
      } catch {
        setError({ message: t("native.operationError"), source });
        return false;
      }
    },
    [t],
  );
  const { createUser, changeRole: changeRoleMutation, setBanned } = mutations;
  const create = useCallback(
    (value: AdminCreateValues) =>
      run("create", () =>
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
      run("update", () =>
        changeRoleMutation.mutateAsync({
          userId: user.id,
          role: user.role === "admin" ? "user" : "admin",
        }),
      ),
    [changeRoleMutation, run],
  );
  const toggleBan = useCallback(
    (user: AdminUser) =>
      run("update", () =>
        setBanned.mutateAsync({
          userId: user.id,
          banned: !user.banned,
          reason: user.banned ? undefined : t("native.suspensionReason"),
        }),
      ),
    [run, setBanned, t],
  );
  const clearError = useCallback(() => setError(null), []);
  const pending = createUser.isPending || changeRoleMutation.isPending || setBanned.isPending;
  const createPending = createUser.isPending;
  const rolePending = changeRoleMutation.isPending;
  const banPending = setBanned.isPending;
  return useMemo(
    () => ({
      error,
      clearError,
      pending,
      createPending,
      rolePending,
      banPending,
      create,
      changeRole,
      toggleBan,
    }),
    [
      banPending,
      changeRole,
      clearError,
      create,
      createPending,
      error,
      pending,
      rolePending,
      toggleBan,
    ],
  );
}
export type AdminOperations = ReturnType<typeof useAdminOperations>;
