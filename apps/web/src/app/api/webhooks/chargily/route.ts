import { createHash } from "node:crypto";
import { verifySignature } from "@chargily/chargily-pay";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@repo/database";
import { checkouts, customers } from "@repo/billing";
import { subscriptionLifecycle } from "@repo/services/billing/server";
import { logger } from "@repo/observability";
import {
  claimWebhookDelivery,
  completeWebhookDelivery,
  failWebhookDelivery,
  WEBHOOK_LEASE_MS,
  type WebhookClaimResult,
} from "@/server/webhook-delivery";

const MAX_WEBHOOK_BODY_BYTES = 1048576;

function payloadTooLarge(): Response {
  return new Response("Webhook payload too large", { status: 413 });
}

function rejectDeclaredBodySize(request: Request): Request | Response {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const normalizedLength = contentLength.trim();
    if (!/^\d+$/.test(normalizedLength)) {
      return new Response("Invalid Content-Length", { status: 400 });
    }
    const declaredBytes = Number(normalizedLength);
    if (!Number.isSafeInteger(declaredBytes)) return payloadTooLarge();
    if (declaredBytes > MAX_WEBHOOK_BODY_BYTES) return payloadTooLarge();
  }
  return request;
}

async function readBoundedWebhookBody(request: Request): Promise<Buffer | Response> {
  const body = request.body;
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (totalBytes + value.byteLength > MAX_WEBHOOK_BODY_BYTES) {
        try {
          await reader.cancel("Webhook payload too large");
        } catch {}
        return payloadTooLarge();
      }
      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const result = Buffer.allocUnsafe(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function providerEventMillis(...values: unknown[]): number | null {
  for (const value of values) {
    if (value instanceof Date) {
      const millis = value.getTime();
      if (Number.isFinite(millis) && millis > 0) return millis;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value) && value > 0)
      return value < 1_000_000_000_000 ? value * 1_000 : value;
    if (typeof value === "string" && value.trim()) {
      const millis = Date.parse(value);
      if (Number.isFinite(millis) && millis > 0) return millis;
    }
  }
  return null;
}

function requireProviderEventMillis(label: string, ...values: unknown[]): number {
  const millis = providerEventMillis(...values);
  if (millis === null) throw new Error(`${label} did not include a valid provider event time`);
  return millis;
}

type CheckoutStatus = typeof checkouts.$inferSelect.status;

function mapChargilyCheckoutStatus(status: string): CheckoutStatus {
  if (status === "paid" || status === "completed") return "completed";
  if (status === "failed" || status === "canceled" || status === "cancelled") return "failed";
  if (status === "expired") return "expired";
  return "pending";
}

function mapChargilyFailureEvent(eventType: string): CheckoutStatus {
  return eventType === "checkout.expired" ? "expired" : "failed";
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function chargilyDeliveryId(payload: Record<string, unknown>, rawBody: Buffer): string {
  // Chargily documents top-level id as the event id; data.id is the checkout id.
  return (
    nonEmptyString(payload.id) ??
    nonEmptyString(payload.event_id) ??
    `body_sha256:${createHash("sha256").update(rawBody).digest("hex")}`
  );
}

const CHARGILY_COMPLETED_EVENTS = new Set(["checkout.paid", "checkout.completed"]);
const CHARGILY_FAILED_EVENTS = new Set([
  "checkout.failed",
  "checkout.canceled",
  "checkout.cancelled",
  "checkout.expired",
]);
const CHARGILY_COMPLETED_STATUSES = new Set(["paid", "completed"]);
const CHARGILY_FAILED_STATUSES = new Set(["failed", "canceled", "cancelled", "expired"]);

function isChargilyCompletedEvent(eventType: string, status: string | null): boolean {
  // The checkout status is the authority. Chargily reports the same checkout
  // under more than one event type, so the status decides whether the payment
  // completed rather than the event name.
  if (status !== null) {
    if (CHARGILY_COMPLETED_STATUSES.has(status)) return true;
    if (CHARGILY_FAILED_STATUSES.has(status)) return false;
  }
  return CHARGILY_COMPLETED_EVENTS.has(eventType);
}

function isChargilyFailedEvent(eventType: string, status: string | null): boolean {
  // The checkout status is the authority, the same way it is for a completed
  // checkout.
  if (status !== null) {
    if (CHARGILY_FAILED_STATUSES.has(status)) return true;
    if (CHARGILY_COMPLETED_STATUSES.has(status)) return false;
  }
  return CHARGILY_FAILED_EVENTS.has(eventType);
}

/**
 * Claim the right to grant this checkout's plan period.
 *
 * Chargily reports the same checkout under more than one event type, and a
 * delivery can be retried, so the claim is what keeps one payment from
 * buying two periods. The claim is leased: a claim left behind by a process
 * that died is taken over once the lease has run out, so a crashed delivery
 * cannot lose the period. A checkout whose period was granted is marked
 * terminally and is never claimed again, however long ago the lease ran out.
 */
async function claimChargilySubscriptionGrant(checkoutId: string): Promise<boolean> {
  const leaseExpiredBefore = new Date(Date.now() - CHARGILY_GRANT_LEASE_MS);
  const [claimed] = await db
    .update(checkouts)
    .set({ subscriptionGrantedAt: new Date() })
    .where(
      and(
        eq(checkouts.provider, "chargily"),
        eq(checkouts.providerCheckoutId, checkoutId),
        isNull(checkouts.subscriptionGrantCompletedAt),
        or(
          isNull(checkouts.subscriptionGrantedAt),
          lt(checkouts.subscriptionGrantedAt, leaseExpiredBefore),
        ),
      ),
    )
    .returning({ id: checkouts.id });
  return claimed !== undefined;
}

/**
 * Mark the claim terminal after the period was granted.
 *
 * The lease timestamp alone cannot distinguish a live claim from a finished
 * one, so without this a later delivery for the same checkout could extend
 * the subscription by another full period.
 */
async function completeChargilySubscriptionGrant(checkoutId: string): Promise<void> {
  await db
    .update(checkouts)
    .set({ subscriptionGrantCompletedAt: new Date() })
    .where(and(eq(checkouts.provider, "chargily"), eq(checkouts.providerCheckoutId, checkoutId)));
}

/** Release a claim so a retry can still grant the period. */
async function releaseChargilySubscriptionGrant(checkoutId: string): Promise<void> {
  await db
    .update(checkouts)
    .set({ subscriptionGrantedAt: null })
    .where(and(eq(checkouts.provider, "chargily"), eq(checkouts.providerCheckoutId, checkoutId)));
}

/**
 * Record a Chargily checkout and grant the period it bought.
 *
 * The checkout row is the source of truth for what the rail reported, and the
 * grant claim on that row is what keeps one payment from buying two periods.
 */
async function processChargilyCheckout(input: {
  eventType: string;
  checkoutId: string;
  status: string | null;
  metadata: Record<string, unknown> | undefined;
  providerCustomerId: string | null;
  eventOccurredAtMs: number | null;
  completed: boolean;
  failed: boolean;
}): Promise<void> {
  const { eventType, checkoutId, status, metadata, completed, failed } = input;
  const existingCheckout = await db.query.checkouts.findFirst({
    where: and(eq(checkouts.provider, "chargily"), eq(checkouts.providerCheckoutId, checkoutId)),
  });
  let userId =
    nonEmptyString(metadata?.userId) ??
    nonEmptyString(metadata?.chargily_user_id) ??
    existingCheckout?.userId ??
    null;
  if (!userId) {
    // A checkout made through a payment link carries no account in its
    // metadata. The Chargily customer it was paid by still identifies the
    // account, when that customer is known to this application.
    const providerCustomerId = nonEmptyString(input.providerCustomerId);
    if (providerCustomerId) {
      const [customer] = await db
        .select({ userId: customers.userId })
        .from(customers)
        .where(
          and(
            eq(customers.provider, "chargily"),
            eq(customers.providerCustomerId, providerCustomerId),
          ),
        )
        .limit(1);
      userId = customer?.userId ?? null;
    }
  }
  if (!userId) {
    // The checkout was not created by this application, so it is not a
    // subscription sale. Retrying it forever would never succeed, but the
    // money was taken, so it is reported as an error an operator can see.
    logger.error(
      `[chargily webhook] ${eventType} for checkout ${checkoutId} carries no account; ` +
        `the payment cannot be granted and needs a refund or a manual grant`,
    );
    return;
  }
  const requestKey = nonEmptyString(metadata?.requestKey);
  const providerEventAt = new Date(
    requireProviderEventMillis(`Chargily ${eventType}`, input.eventOccurredAtMs),
  );
  const checkoutStatus = completed
    ? ("completed" as const)
    : failed
      ? mapChargilyFailureEvent(eventType)
      : mapChargilyCheckoutStatus(status ?? "pending");
  if (requestKey)
    await db
      .update(checkouts)
      .set({
        providerCheckoutId: checkoutId,
        status: checkoutStatus,
        metadata,
        providerEventAt,
        creationState: "ready",
        creationStartedAt: null,
        creationLeaseToken: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(checkouts.userId, userId),
          eq(checkouts.provider, "chargily"),
          eq(checkouts.requestKey, requestKey),
          eq(checkouts.creationState, "creating"),
        ),
      );
  const [stored] = await db
    .insert(checkouts)
    .values({
      userId,
      provider: "chargily",
      providerCheckoutId: checkoutId,
      requestKey,
      status: checkoutStatus,
      metadata,
      providerEventAt,
    })
    .onConflictDoUpdate({
      target: [checkouts.provider, checkouts.providerCheckoutId],
      set: {
        requestKey,
        status: checkoutStatus,
        metadata,
        providerEventAt,
        creationState: "ready",
        creationStartedAt: null,
        creationLeaseToken: null,
        updatedAt: new Date(),
      },
      setWhere: and(
        eq(checkouts.userId, userId),
        sql`${checkouts.providerEventAt} IS NULL OR ${checkouts.providerEventAt} <= ${providerEventAt}`,
      ),
    })
    .returning({ id: checkouts.id });
  if (!stored && existingCheckout?.userId !== userId)
    throw new Error(`Chargily checkout ${checkoutId} belongs to another actor`);
  if (!completed && !failed) return;
  if (!completed) {
    // A failed or expired checkout grants nothing and cancels nothing, and it
    // has no plan to grant. Return before the plan check so a provider retry is
    // acknowledged instead of failing forever with a 500.
    // Coverage a previous payment opened simply runs out on its own.
    logger.info(`[chargily webhook] ${eventType} for checkout ${checkoutId} granted no coverage`);
    return;
  }
  const planId = nonEmptyString(metadata?.planId);
  if (!planId) {
    throw new Error(`Chargily ${eventType} event did not include a plan`);
  }
  if (!(await claimChargilySubscriptionGrant(checkoutId))) {
    // This checkout already bought its period. Chargily reports the same
    // checkout under more than one event type, and a delivery can be retried,
    // so one payment must not buy two periods.
    logger.info(`[chargily webhook] checkout ${checkoutId} already bought its period`);
    return;
  }
  // The plan decides how long a Chargily payment buys. Chargily cannot
  // charge again on its own, so the period is computed here and the row
  // records that it does not renew by itself.
  let applied;
  try {
    applied = await subscriptionLifecycle.grantPaidPeriod({
      userId,
      planId,
      provider: "chargily",
      providerSubscriptionId: checkoutId,
      paidAt: providerEventAt,
      metadata,
      providerEventAt,
    });
  } catch (error) {
    // The claim is released so a retry can still grant the period.
    await releaseChargilySubscriptionGrant(checkoutId);
    throw error;
  }
  if (applied.outcome === "applied") {
    await completeChargilySubscriptionGrant(checkoutId);
  }
  if (applied.outcome === "superseded") {
    // The claim is released so the retry can still grant the period.
    await releaseChargilySubscriptionGrant(checkoutId);
    throw new Error(`Chargily checkout ${checkoutId} was superseded; retry`);
  }
  if (applied.outcome === "skipped") {
    // The grant did not happen, so the claim is released.
    await releaseChargilySubscriptionGrant(checkoutId);
    logger.error(`[chargily webhook] checkout ${checkoutId} was not granted: ${applied.reason}`);
  }
}

/** How long a grant claim is held before another delivery may take it over. */
const CHARGILY_GRANT_LEASE_MS = WEBHOOK_LEASE_MS;

export async function POST(req: Request): Promise<Response> {
  const declaredBodyRejection = rejectDeclaredBodySize(req);
  if (declaredBodyRejection instanceof Response) return declaredBodyRejection;
  const bodyResult = await readBoundedWebhookBody(declaredBodyRejection);
  if (bodyResult instanceof Response) return bodyResult;
  const buf = bodyResult;
  const sig = req.headers.get("signature");
  if (!sig) return new Response("Missing signature header", { status: 400 });
  const secret = process.env.CHARGILY_SECRET_KEY ?? process.env.CHARGILY_WEBHOOK_SECRET ?? "";
  if (!secret || secret.startsWith("REPLACE_WITH"))
    return new Response("CHARGILY_SECRET_KEY missing - server-only", { status: 400 });
  try {
    if (!verifySignature(buf, sig, secret))
      return new Response("Invalid signature", { status: 403 });
  } catch (error) {
    logger.error(
      `[chargily webhook] signature verification failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return new Response("Invalid signature", { status: 403 });
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(buf.toString("utf-8")) as Record<string, unknown>;
  } catch {
    return new Response("Invalid JSON payload", { status: 400 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return new Response("Invalid webhook payload", { status: 400 });
  const data =
    payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : payload;
  const eventId = chargilyDeliveryId(payload, buf);
  const eventType =
    nonEmptyString(payload.type) ??
    nonEmptyString(payload.event) ??
    `checkout.${nonEmptyString(data.status) ?? "updated"}`;
  const eventOccurredAtMs = providerEventMillis(
    payload.created_at,
    payload.createdAt,
    data.created_at,
    data.updated_at,
    data.createdAt,
    data.updatedAt,
  );
  let claim: WebhookClaimResult;
  try {
    claim = await claimWebhookDelivery("chargily", eventId, eventType, payload);
  } catch (error) {
    logger.error(
      `[chargily webhook] delivery claim failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return new Response("Idempotency store unavailable", {
      status: 500,
      headers: { "Retry-After": "60" },
    });
  }
  if (claim.status === "completed") return new Response("already processed", { status: 200 });
  if (claim.status === "in_flight")
    return new Response("delivery in progress", { status: 503, headers: { "Retry-After": "5" } });
  try {
    const status = nonEmptyString(data.status) ?? nonEmptyString(payload.status);
    const checkoutId = nonEmptyString(data.id);
    const completed = isChargilyCompletedEvent(eventType, status);
    const failed = isChargilyFailedEvent(eventType, status);
    if ((completed || failed) && !checkoutId)
      throw new Error(`Chargily ${eventType} event did not include data.id`);
    if (checkoutId && (completed || failed || status)) {
      await processChargilyCheckout({
        eventType,
        checkoutId,
        status,
        metadata: (data.metadata ?? payload.metadata) as Record<string, unknown> | undefined,
        providerCustomerId: nonEmptyString(data.customer_id),
        eventOccurredAtMs: eventOccurredAtMs,
        completed,
        failed,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[chargily webhook] handler failed: ${message}`);
    try {
      await failWebhookDelivery("chargily", eventId, claim.leaseToken, message);
    } catch (releaseError) {
      logger.error(
        `[chargily webhook] claim release failed: ${releaseError instanceof Error ? releaseError.message : String(releaseError)}`,
      );
    }
    return new Response("Webhook handler failed", {
      status: 500,
      headers: { "Retry-After": "60" },
    });
  }
  try {
    await completeWebhookDelivery("chargily", eventId, claim.leaseToken);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[chargily webhook] completion failed: ${message}`);
    try {
      await failWebhookDelivery("chargily", eventId, claim.leaseToken, message);
    } catch (releaseError) {
      logger.error(
        `[chargily webhook] claim release failed: ${releaseError instanceof Error ? releaseError.message : String(releaseError)}`,
      );
    }
    return new Response("Webhook event store unavailable", {
      status: 500,
      headers: { "Retry-After": "60" },
    });
  }
  logger.info(`[chargily webhook] processed ${eventType} ${eventId}`);
  return new Response("ok", { status: 200 });
}
