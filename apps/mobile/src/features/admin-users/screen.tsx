import type * as React from "react";
import { useAdminIdentity, useAdminUsers } from "./queries";
import { useAdminOperations } from "./use-admin-operations";
import { useAdminPaymentsHandoff } from "./use-admin-payments-handoff";
import { useAdminSearch, useAdminCreateForm } from "./use-admin-forms";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { AdminView } from "./components/admin-view";
export interface AdminScreenState {
  identity: ReturnType<typeof useAdminIdentity>;
  users: ReturnType<typeof useAdminUsers>;
  operations: ReturnType<typeof useAdminOperations>;
  paymentsHandoff: ReturnType<typeof useAdminPaymentsHandoff>;
  search: ReturnType<typeof useAdminSearch>["form"];
  create: ReturnType<typeof useAdminCreateForm>;
}
const SEARCH_DEBOUNCE_MS = 300;
export function AdminScreen(): React.JSX.Element {
  const identity = useAdminIdentity();
  const search = useAdminSearch();
  // The input stays local and responsive; only a settled value reaches the API.
  const debouncedSearch = useDebouncedValue(search.value, SEARCH_DEBOUNCE_MS);
  const users = useAdminUsers(debouncedSearch, identity.isAdmin);
  const operations = useAdminOperations();
  const paymentsHandoff = useAdminPaymentsHandoff();
  const create = useAdminCreateForm(operations);
  return (
    <AdminView
      state={{ identity, users, operations, paymentsHandoff, create, search: search.form }}
    />
  );
}
