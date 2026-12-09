import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Query } from "@tanstack/react-query";
import { NATIVE_QUERY_CACHE_PREFIX } from "./query-client";

/**
 * Persisted-cache allowlist.
 *
 * Only public, non-account data may survive a restart: catalog and retrieval
 * reads that an anonymous visitor could make. Identity, billing, admin,
 * workspace and agent data are never persisted, even inside an auth-scoped
 * blob, because a device backup, a shared phone or a stale scope would expose
 * them. A query is excluded unless its root key is listed here, so a new query
 * is private by default.
 */
const PERSISTABLE_QUERY_ROOTS: readonly string[] = ["catalog", "retrieval", "public"];

function queryRoot(query: Query): string | null {
  const first = query.queryKey[0];
  if (typeof first === "string") return first;
  // oRPC keys put the procedure path first: [["retrieval", "search"], {...}].
  if (Array.isArray(first)) {
    const segments = first.filter((segment): segment is string => typeof segment === "string");
    return segments.length > 0 ? segments.join("/") : null;
  }
  return null;
}

export function canPersistQuery(query: Query): boolean {
  if (query.state.status !== "success") return false;
  const root = queryRoot(query);
  if (root === null) return false;
  return PERSISTABLE_QUERY_ROOTS.some((prefix) => root === prefix || root.startsWith(prefix + "/"));
}

/**
 * Delete every persisted cache blob on this device.
 *
 * Called when an auth scope ends (sign-out, account deletion) so the next
 * account cannot inherit the previous account's offline data. Failures are
 * logged, not thrown: the server session is already gone.
 */
export async function purgePersistedQueryCaches(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const persisted = keys.filter((key) => key.startsWith(NATIVE_QUERY_CACHE_PREFIX));
    if (persisted.length > 0) await AsyncStorage.multiRemove(persisted);
  } catch (error) {
    console.warn("[offline] Could not purge persisted query caches", error);
  }
}
