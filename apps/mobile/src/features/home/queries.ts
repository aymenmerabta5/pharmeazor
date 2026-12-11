import { authClient } from "@/lib/auth-client";

export function useHomeIdentity() {
  const { data: session, isPending, error, refetch } = authClient.useSession();
  return {
    user: session?.user,
    isPending,
    error,
    retry: async () => {
      await refetch();
    },
  };
}
