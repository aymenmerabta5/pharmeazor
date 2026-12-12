import { useInfiniteQuery } from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";
import { useMeQuery } from "@/hooks/use-me";
import { orpc } from "@/lib/orpc";

const ADMIN_USERS_PAGE_SIZE = 50;

export function useAdminIdentity() {
  const {
    data: session,
    isPending: sessionPending,
    error: sessionError,
    refetch: refetchSession,
  } = authClient.useSession();
  const application = useMeQuery(Boolean(session?.user));
  const role = application.data?.user?.role ?? "user";
  return {
    sessionPending,
    hasSession: Boolean(session?.user),
    applicationPending: application.isPending,
    isAdmin: role === "admin" || role === "superAdmin",
    // A failed identity read is not the same as a non-administrator.
    error: sessionError ?? application.error ?? null,
    retry: async () => {
      await Promise.all([refetchSession(), application.refetch()]);
    },
  };
}

export function useAdminUsers(search: string, isAdmin: boolean) {
  const query = useInfiniteQuery(
    orpc.adminUsers.list.infiniteOptions({
      input: (page: number) => ({
        search: search.trim() || undefined,
        page,
        limit: ADMIN_USERS_PAGE_SIZE,
      }),
      initialPageParam: 1,
      getNextPageParam: (lastPage, allPages, lastPageParam) => {
        if (lastPage.users.length === 0) return undefined;
        const loaded = allPages.reduce((count, page) => count + page.users.length, 0);
        return loaded < lastPage.total ? lastPageParam + 1 : undefined;
      },
      enabled: isAdmin,
    }),
  );
  const users = query.data?.pages.flatMap((page) => page.users) ?? [];
  const total = query.data?.pages[query.data.pages.length - 1]?.total;
  return { ...query, users, total };
}
