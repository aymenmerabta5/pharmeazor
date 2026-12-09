import { authClient } from "@/lib/auth-client";
import { purgePersistedQueryCaches } from "@/lib/query-persistence";
export async function signOutMobile(): Promise<void> {
  try {
    await authClient.signOut();
  } finally {
    // The server session is gone either way; drop every persisted cache blob so
    // the next account on this device starts clean.
    await purgePersistedQueryCaches();
  }
}
