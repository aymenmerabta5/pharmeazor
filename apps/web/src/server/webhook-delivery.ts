import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@repo/database";
import { webhook_events } from "@repo/billing";

/**
 * The claim/lease/complete protocol shared by every billing webhook.
 *
 * A provider delivery may be retried, and two replicas may process the same
 * event at once. The composite (provider, providerEventId) row is the lock:
 * a delivery is claimed once, finished with the lease token it claimed, and a
 * stale claim is taken over only after the lease expired. Both webhook routes
 * use this module so a fix cannot land in one copy and miss the other.
 */

/** How long a claimed delivery may run before another worker can reclaim it. */
export const WEBHOOK_LEASE_MS = 5 * 60 * 1_000;

export type WebhookPayload = NonNullable<typeof webhook_events.$inferInsert.payload>;
export type WebhookProvider = typeof webhook_events.$inferInsert.provider;
export type WebhookClaimResult =
  | { status: "claimed"; leaseToken: string }
  | { status: "completed" }
  | { status: "in_flight" };

export async function claimWebhookDelivery(
  provider: WebhookProvider,
  providerEventId: string,
  type: string,
  payload: WebhookPayload,
): Promise<WebhookClaimResult> {
  const now = new Date();
  const leaseToken = randomUUID();
  const [inserted] = await db
    .insert(webhook_events)
    .values({
      provider,
      providerEventId,
      type,
      payload,
      processed: false,
      attemptCount: 1,
      processingStartedAt: now,
      leaseToken,
    })
    .onConflictDoNothing({ target: [webhook_events.provider, webhook_events.providerEventId] })
    .returning({ leaseToken: webhook_events.leaseToken });
  if (inserted?.leaseToken) return { status: "claimed", leaseToken: inserted.leaseToken };
  const existing = await db.query.webhook_events.findFirst({
    where: and(
      eq(webhook_events.provider, provider),
      eq(webhook_events.providerEventId, providerEventId),
    ),
  });
  if (existing?.processed) return { status: "completed" };
  if (!existing) throw new Error("Webhook delivery claim disappeared");
  if (
    existing.processingStartedAt &&
    existing.processingStartedAt.getTime() > now.getTime() - WEBHOOK_LEASE_MS
  )
    return { status: "in_flight" };
  // CAS the persisted owner token (and its timestamp) so exactly one stale-worker reclaim wins.
  const leaseOwnerGuard = existing.leaseToken
    ? eq(webhook_events.leaseToken, existing.leaseToken)
    : isNull(webhook_events.leaseToken);
  const leaseTimeGuard = existing.processingStartedAt
    ? eq(webhook_events.processingStartedAt, existing.processingStartedAt)
    : isNull(webhook_events.processingStartedAt);
  const [reclaimed] = await db
    .update(webhook_events)
    .set({
      type,
      payload,
      processingStartedAt: now,
      leaseToken,
      lastError: null,
      attemptCount: sql`${webhook_events.attemptCount} + 1`,
    })
    .where(
      and(
        eq(webhook_events.provider, provider),
        eq(webhook_events.providerEventId, providerEventId),
        eq(webhook_events.processed, false),
        leaseOwnerGuard,
        leaseTimeGuard,
      ),
    )
    .returning({ leaseToken: webhook_events.leaseToken });
  return reclaimed?.leaseToken
    ? { status: "claimed", leaseToken: reclaimed.leaseToken }
    : { status: "in_flight" };
}

export async function failWebhookDelivery(
  provider: WebhookProvider,
  providerEventId: string,
  leaseToken: string,
  error: string,
): Promise<void> {
  await db
    .update(webhook_events)
    .set({ processingStartedAt: null, leaseToken: null, lastError: error.slice(0, 2_000) })
    .where(
      and(
        eq(webhook_events.provider, provider),
        eq(webhook_events.providerEventId, providerEventId),
        eq(webhook_events.processed, false),
        eq(webhook_events.leaseToken, leaseToken),
      ),
    );
}

export async function completeWebhookDelivery(
  provider: WebhookProvider,
  providerEventId: string,
  leaseToken: string,
): Promise<void> {
  const [completed] = await db
    .update(webhook_events)
    .set({
      processed: true,
      processedAt: new Date(),
      processingStartedAt: null,
      leaseToken: null,
      lastError: null,
    })
    .where(
      and(
        eq(webhook_events.provider, provider),
        eq(webhook_events.providerEventId, providerEventId),
        eq(webhook_events.processed, false),
        eq(webhook_events.leaseToken, leaseToken),
      ),
    )
    .returning({ id: webhook_events.id });
  if (!completed) throw new Error("Webhook delivery completion was not stored");
}
