"use client";
import { identityClient, identityPasskeyClient } from "@/lib/auth-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  authScopedQueryKey,
  currentQueryAuthScope,
  queryInitialDataForScope,
  type QueryAuthScope,
} from "@/lib/query-client";
import { orpc } from "@/lib/orpc";
import { useMeQuery } from "@/hooks/use-me";
import type { AgentQuotaSnapshot } from "@repo/contracts";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import type {
  IdentitySessionInitialData,
  IdentitySessionsInitialState,
  PasskeySummary,
} from "./model";

export function useSettingsIdentityQuery() {
  const session = identityClient.useSession();
  const application = useMeQuery();
  return {
    user: application.data?.user,
    isPending: session.isPending || Boolean(session.data?.user && application.isPending),
    error: session.error ?? application.error,
    sessionId: session.data?.session.id,
    twoFactorEnabled: session.data?.user
      ? Reflect.get(session.data.user, "twoFactorEnabled") === true
      : false,
    retry: async () => {
      await Promise.all([session.refetch(), application.refetch()]);
    },
  };
}

export function identitySessionsQueryKey(scope: QueryAuthScope) {
  return authScopedQueryKey(scope, orpc.identity.sessions.list.key({ type: "query" }));
}
export function identitySessionsQueryOptions(
  scope: QueryAuthScope | null,
  initialData?: IdentitySessionInitialData[],
  initialScope?: QueryAuthScope,
) {
  const options = orpc.identity.sessions.list.queryOptions({
    input: {},
    initialData: queryInitialDataForScope(scope, initialScope, initialData),
  });
  return {
    ...options,
    queryKey: scope
      ? authScopedQueryKey(scope, options.queryKey)
      : ["auth", "anonymous", "identity-sessions"],
    enabled: Boolean(scope),
  };
}
export function useSettingsSessionsQuery({
  initialSessions,
  initialScope,
}: IdentitySessionsInitialState) {
  const queryClient = useQueryClient();
  const session = identityClient.useSession();
  const scope =
    currentQueryAuthScope(queryClient) ?? (session.isPending ? (initialScope ?? null) : null);
  return useQuery(identitySessionsQueryOptions(scope, initialSessions, initialScope));
}

/**
 * The account's own assistant quota from the project-owned route.
 *
 * The web settings page reads the same facade on the server, so the aggregation
 * and the limit policy exist once.
 */
async function fetchAgentQuota(): Promise<AgentQuotaSnapshot> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/quota`, {
    headers: await mobileRouteHeaders(),
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("quota_request_failed");
  return (await response.json()) as AgentQuotaSnapshot;
}

export function passkeyListQueryKey(scope: QueryAuthScope) {
  return authScopedQueryKey({ ...scope, tenantId: null, teamId: null }, ["identity", "passkeys"]);
}

/**
 * Plain passkey-list adapter: the one network call behind `usePasskeyListQuery`.
 * List needs no WebAuthn ceremony, so it goes through the auth client's own
 * fetch (the Expo cookie store) via `identityPasskeyClient`.
 */
export async function fetchPasskeyList(
  options: { signal?: AbortSignal } = {},
): Promise<PasskeySummary[]> {
  const result = await identityPasskeyClient.list(options);
  if (result.error) throw new Error("Passkeys could not be loaded", { cause: result.error });
  return (result.data ?? []) as PasskeySummary[];
}

export function usePasskeyListQuery() {
  const queryClient = useQueryClient();
  const scope = currentQueryAuthScope(queryClient);
  return useQuery({
    queryKey: scope ? passkeyListQueryKey(scope) : (["auth", "anonymous", "passkeys"] as const),
    enabled: Boolean(scope),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      signal.throwIfAborted();
      const result = await fetchPasskeyList({ signal });
      signal.throwIfAborted();
      return result;
    },
  });
}

export function useAgentQuotaQuery() {
  return useQuery({
    queryKey: ["settings", "agent-quota"] as const,
    queryFn: fetchAgentQuota,
    staleTime: 30_000,
  });
}
