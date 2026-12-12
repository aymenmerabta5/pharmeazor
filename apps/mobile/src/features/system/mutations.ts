import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";

/**
 * The administrator bypass for maintenance mode.
 *
 * Posts the token to the same endpoint the web form uses and reports whether
 * the server accepted it; the caller owns the pending and failure state.
 */
export async function submitMaintenanceAccess(token: string): Promise<boolean> {
  const apiBaseUrl = resolveMobileApiBaseUrl();
  const response = await fetch(`${apiBaseUrl}/maintenance/access`, {
    method: "POST",
    credentials: "include",
    headers: {
      ...(await mobileRouteHeaders()),
      "content-type": "application/x-www-form-urlencoded",
      origin: apiBaseUrl,
    },
    body: new URLSearchParams({ token }).toString(),
  });
  return response.ok;
}
