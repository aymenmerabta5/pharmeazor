import * as React from "react";
import { useRouter } from "expo-router";
import { submitMaintenanceAccess } from "./mutations";

/** The maintenance screen's administrator-access form. */
export function useMaintenance() {
  const router = useRouter();
  const [administratorAccessOpen, setAdministratorAccessOpen] = React.useState(false);
  const [token, setToken] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  async function submitAccess(): Promise<void> {
    setPending(true);
    setFailed(false);
    try {
      const accepted = await submitMaintenanceAccess(token);
      if (!accepted) {
        setFailed(true);
        return;
      }
      router.replace("/");
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return {
    administratorAccessOpen,
    setAdministratorAccessOpen,
    token,
    setToken,
    pending,
    failed,
    submitAccess,
  };
}
