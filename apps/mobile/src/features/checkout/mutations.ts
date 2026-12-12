import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { env } from "@repo/config/expo";
import { orpcClient } from "@/lib/orpc";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import type { CheckoutRail } from "./model";

WebBrowser.maybeCompleteAuthSession();

function secureRequestKey(): string {
  const cryptoValue: unknown = Reflect.get(globalThis, "crypto");
  if (typeof cryptoValue !== "object" || cryptoValue === null)
    throw new Error("Secure random generation is unavailable");
  const randomUUID: unknown = Reflect.get(cryptoValue, "randomUUID");
  if (typeof randomUUID === "function") {
    const value: unknown = Reflect.apply(randomUUID, cryptoValue, []);
    if (
      typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    )
      return value;
  }
  const getRandomValues: unknown = Reflect.get(cryptoValue, "getRandomValues");
  if (typeof getRandomValues !== "function")
    throw new Error("Secure random generation is unavailable");
  const bytes = new Uint8Array(16);
  Reflect.apply(getRandomValues, cryptoValue, [bytes]);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Where a hosted checkout returns to.
 *
 * Mirrors `billingReturnUrl` in the billing feature, which now targets this
 * route: success and cancel land back on `/checkout` with the outcome in the
 * `checkout` query parameter, so one screen renders both the order and the
 * provider's verdict.
 */
function checkoutReturnUrl(status: "success" | "cancel" | "return"): string {
  const configured = new URL(env.EXPO_PUBLIC_APP_URL);
  if (configured.username || configured.password)
    throw new Error("EXPO_PUBLIC_APP_URL must not contain credentials");
  if (configured.protocol === "https:" || configured.protocol === "http:") {
    const result = new URL("/checkout", configured);
    result.searchParams.set("checkout", status);
    return result.toString();
  }
  if (["javascript:", "data:", "file:", "blob:"].includes(configured.protocol))
    throw new Error("EXPO_PUBLIC_APP_URL must be an application URL or deep link");
  const route = configured.hostname
    ? `/${configured.hostname}${configured.pathname}`
    : configured.pathname;
  if (route.replace(/\/$/, "") !== "/checkout")
    throw new Error("The configured checkout deep link must target /checkout");
  configured.searchParams.set("checkout", status);
  return configured.toString();
}

async function openProviderUrl(
  value: string,
  isCurrent: () => boolean,
  returnUrl?: string,
): Promise<void> {
  const parsed = new URL(value);
  const localHttp =
    parsed.protocol === "http:" &&
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname);
  if ((parsed.protocol !== "https:" && !localHttp) || parsed.username || parsed.password)
    throw new Error("Billing provider returned an unsafe URL");
  if (!isCurrent()) return;
  if (returnUrl) {
    await WebBrowser.openAuthSessionAsync(parsed.toString(), returnUrl);
    return;
  }
  const canOpen = await Linking.canOpenURL(parsed.toString());
  if (!isCurrent()) return;
  if (!canOpen) throw new Error("No browser can open the billing URL");
  await Linking.openURL(parsed.toString());
}

/**
 * A provider checkout that could not start.
 *
 * `RAIL_UNAVAILABLE` is the honest answer when the rail is not provisioned
 * yet: the catalog sells the plan, but this rail has no price id or API key.
 * Everything else is a transient request failure the customer can retry.
 * Mirrors `failureCode` in the web checkout server action.
 */
export type CheckoutSubmitFailure = "RAIL_UNAVAILABLE" | "REQUEST_FAILED";

function railFailureCode(error: unknown): CheckoutSubmitFailure {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (
      current.message.startsWith("BILLING_PRICE_NOT_PROVISIONED") ||
      current.message.startsWith("BILLING_PRICE_NOT_FOUND") ||
      current.message.includes("is not configured")
    )
      return "RAIL_UNAVAILABLE";
    current = current.cause;
  }
  return "REQUEST_FAILED";
}

export interface StartCheckoutInput {
  rail: CheckoutRail;
  planId: string;
  requestKey: string;
}

export type StartCheckoutResult = { url: string } | { failure: CheckoutSubmitFailure };

/**
 * Start a hosted checkout on the chosen rail, then open the provider page.
 *
 * The provider URL is produced server-side by the same `billing.createCheckout`
 * endpoint the billing screen uses, and checked before it is opened.
 */
export async function startRailCheckout(
  input: StartCheckoutInput,
  isCurrent: () => boolean,
): Promise<StartCheckoutResult> {
  const successUrl = checkoutReturnUrl("success");
  let url: string;
  try {
    const result = await orpcClient.billing.createCheckout({
      provider: input.rail,
      planId: input.planId,
      successUrl,
      failureUrl: checkoutReturnUrl("cancel"),
      requestKey: input.requestKey,
    });
    url = result.url;
  } catch (error) {
    return { failure: railFailureCode(error) };
  }
  if (!isCurrent()) return { url };
  await openProviderUrl(url, isCurrent, successUrl);
  return { url };
}

/**
 * Why a balance purchase did not happen.
 *
 * `INSUFFICIENT_FUNDS` is a normal outcome, not an error: the customer needs a
 * top-up before this plan is affordable. `PLAN_UNAVAILABLE` means the catalog
 * has no DZD price for the plan, which no retry can fix. Mirrors
 * `BalancePurchaseFailure` in the web checkout server action.
 */
export type BalancePurchaseFailure = "INSUFFICIENT_FUNDS" | "PLAN_UNAVAILABLE" | "REQUEST_FAILED";

function balanceFailureCode(error: unknown): BalancePurchaseFailure {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (code === "APPLICATION_INSUFFICIENT_FUNDS" || code === "INSUFFICIENT_FUNDS")
      return "INSUFFICIENT_FUNDS";
    if (code === "NOT_CONFIGURED" || current.message.startsWith("BILLING_PRICE_NOT_FOUND"))
      return "PLAN_UNAVAILABLE";
    current = current.cause;
  }
  return "REQUEST_FAILED";
}

export interface PayWithBalanceInput {
  planId: string;
  requestKey: string;
}

export type PayWithBalanceResult =
  | { periodEnd: string | null }
  | { failure: BalancePurchaseFailure };

/**
 * Spend the wallet balance on one period.
 *
 * The web checkout reaches `billing.purchaseWithBalance` through a server
 * action; the phone posts to the twin Next route
 * (`POST /api/billing/purchase-with-balance`), which settles the same
 * application call and returns the same `{ periodEnd } | { failure }`
 * union. The amount never leaves the server: this only names the plan
 * and a replay key, which is what makes a retried tap buy one period
 * rather than two.
 */
export async function payWithBalancePurchase(
  input: PayWithBalanceInput,
): Promise<PayWithBalanceResult> {
  try {
    const headers = await mobileRouteHeaders();
    headers["Content-Type"] = "application/json";
    const response = await fetch(`${resolveMobileApiBaseUrl()}/api/billing/purchase-with-balance`, {
      method: "POST",
      headers,
      credentials: "include",
      cache: "no-store",
      body: JSON.stringify(input),
    });
    const body: unknown = await response.json().catch(() => null);
    if (body && typeof body === "object") {
      const failure = (body as { failure?: unknown }).failure;
      if (typeof failure === "string") return { failure: failure as BalancePurchaseFailure };
      if ("periodEnd" in body) {
        const periodEnd = (body as { periodEnd?: unknown }).periodEnd;
        return { periodEnd: typeof periodEnd === "string" ? periodEnd : null };
      }
    }
    return { failure: "REQUEST_FAILED" };
  } catch (error) {
    return { failure: balanceFailureCode(error) };
  }
}

/** A fresh replay key for one checkout attempt. */
export function newCheckoutRequestKey(): string {
  return secureRequestKey();
}
