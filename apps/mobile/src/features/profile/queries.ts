import { authClient } from "@/lib/auth-client";
import { useMeQuery } from "@/hooks/use-me";

export function useProfileIdentity() {
  const session = authClient.useSession();
  const application = useMeQuery(Boolean(session.data?.user));
  return {
    user: application.data?.user ?? session.data?.user,
    isPending: session.isPending || Boolean(session.data?.user && application.isPending),
    error: session.error ?? application.error,
    retry: async () => {
      await Promise.all([session.refetch(), application.refetch()]);
    },
  };
}
