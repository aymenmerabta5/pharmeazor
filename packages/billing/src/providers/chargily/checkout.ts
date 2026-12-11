/**
 * Chargily checkout creation — product->price->checkout.
 */
import {
  CHARGILY_LIST_PAGE_SIZE,
  ensureServerOnly,
  getChargilyClient,
  type ChargilyProviderConfig,
} from "./client";
import type { CreateCheckoutInput, CreateCheckoutOutput } from "../interface";

/**
 * Chargily serves its checkout page over HTTPS, but test mode returns the
 * http:// URL that redirects there. Upgrade it so the browser goes straight
 * to the secure origin; any other insecure URL still fails the shared policy.
 */
function secureCheckoutUrl(value: string): string {
  const url = new URL(value);
  if (
    url.protocol === "http:" &&
    (url.hostname === "chargily.dz" || url.hostname.endsWith(".chargily.dz"))
  ) {
    url.protocol = "https:";
  }
  return url.toString();
}

export async function createChargilyCheckout(
  input: CreateCheckoutInput,
  config?: ChargilyProviderConfig | Record<string, unknown>,
): Promise<CreateCheckoutOutput> {
  ensureServerOnly();
  if (!input.priceId)
    throw new Error(
      "CHARGILY_MISSING_PRICE_ID: priceId required (Chargily price id from createPrice).",
    );
  if (!input.successUrl) throw new Error("CHARGILY_MISSING_SUCCESS_URL: successUrl required.");

  const quantity = input.quantity && input.quantity > 0 ? input.quantity : 1;
  const paymentMethodRaw = (input.paymentMethod ?? "edahabia").toString().toLowerCase();
  const paymentMethod = paymentMethodRaw === "cib" ? "cib" : "edahabia";
  const locale = (() => {
    const l = (input.locale ?? "en").toString().toLowerCase();
    if (l === "ar" || l === "fr" || l === "en") return l;
    return "en" as const;
  })();

  const successUrl = input.successUrl;
  const failureUrl =
    input.failureUrl ??
    input.cancelUrl ??
    successUrl + (successUrl.includes("?") ? "&status=canceled" : "?status=canceled");

  const c = getChargilyClient(config);

  if (input.requestKey) {
    // Chargily does not expose an idempotency-key argument. Reconcile by the
    // stable application key before creating another remote checkout.
    const existing = (await c.listCheckouts(CHARGILY_LIST_PAGE_SIZE)).data.find(
      (candidate) =>
        candidate.metadata?.userId === input.userId &&
        candidate.metadata?.requestKey === input.requestKey,
    );
    if (existing) {
      if (!existing.checkout_url) {
        throw new Error("CHARGILY_RECONCILIATION_NO_URL: existing checkout url missing");
      }
      return {
        id: existing.id,
        url: secureCheckoutUrl(existing.checkout_url),
        providerCheckoutId: existing.id,
      };
    }
  }

  const checkout = await c.createCheckout({
    items: [{ price: input.priceId, quantity }],
    success_url: successUrl,
    failure_url: failureUrl,
    payment_method: paymentMethod,
    locale,
    pass_fees_to_customer: input.passFeesToCustomer,
    collect_shipping_address: input.collectShippingAddress,
    customer_id: input.customerId,
    description: input.productId ? `Checkout for ${input.productId}` : undefined,
    metadata: {
      ...input.metadata,
      userId: input.userId,
      requestKey: input.requestKey,
      priceId: input.priceId,
      productId: input.productId ?? undefined,
      provider: "chargily",
      payment_method: paymentMethod,
      chargily_user_id: input.userId,
      customerEmail: input.customerEmail ?? undefined,
      recurring: "manual_via_cron",
    },
  });

  const url = checkout.checkout_url;
  if (!url)
    throw new Error(
      `CHARGILY_MISSING_CHECKOUT_URL: checkout_url missing. Response: ${JSON.stringify(checkout).slice(0, 900)}`,
    );

  return { id: checkout.id, url: secureCheckoutUrl(url), providerCheckoutId: checkout.id };
}
