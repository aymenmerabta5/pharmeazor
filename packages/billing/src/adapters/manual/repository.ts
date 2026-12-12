import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { db, users, manualPayments, manualCreditLedger } from "@repo/database";
import { deleteFile, getFile, putFile } from "@repo/storage";
import {
  ManualPaymentError,
  MAX_MANUAL_PENDING,
  MAX_MANUAL_RECEIPTS_PER_OWNER,
  type ManualPayment,
  type ManualPaymentRepository,
  type ManualPaymentReviewInput,
  type ValidatedManualPaymentSubmitInput,
} from "../../domain/manual-payment";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type QueryConnection = Pick<Transaction, "select">;
type PaymentRow = typeof manualPayments.$inferSelect;
/** Storage writes time out after 30s, so a reservation this old is abandoned. */
const STALE_UPLOAD_MS = 15 * 60_000;

async function requireActor(connection: QueryConnection, id: string, admin = false) {
  const [actor] = await connection
    .select({
      id: users.id,
      role: users.role,
      banned: users.banned,
      emailVerified: users.emailVerified,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1)
    .for("share");
  if (!actor) throw new ManualPaymentError("UNAUTHENTICATED", "Sign in to access manual payments");
  if (actor.banned || !actor.emailVerified)
    throw new ManualPaymentError("FORBIDDEN", "An active verified account is required");
  if (admin && actor.role !== "admin" && actor.role !== "superAdmin")
    throw new ManualPaymentError("FORBIDDEN", "Administrator access is required");
  return { id: actor.id, role: actor.role };
}

function paymentDto(row: PaymentRow): ManualPayment {
  if (
    row.currency !== "DZD" ||
    !["pending", "approved", "rejected"].includes(row.status) ||
    !Number.isSafeInteger(row.amountMinor)
  ) {
    throw new Error("Manual payment record is invalid or upload is incomplete");
  }
  return {
    id: row.id,
    ownerId: row.ownerId,
    ownerEmail: null,
    planId: row.planId,
    amountMinor: row.amountMinor,
    currency: "DZD",
    status: row.status as ManualPayment["status"],
    method: row.method,
    reference: row.reference,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewerId: row.reviewerId,
    reason: row.reason,
  };
}

function hash(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

async function balance(connection: QueryConnection, id: string): Promise<number> {
  // Sum in PostgreSQL numeric first: never let JavaScript round an oversized total.
  // Purchases are negative rows, so the same query returns spendable credit.
  const [total] = await connection
    .select({ amount: sql<string>`coalesce(sum(${manualCreditLedger.amountMinor}), 0)::text` })
    .from(manualCreditLedger)
    .where(eq(manualCreditLedger.ownerId, id));
  const value = BigInt(total?.amount ?? "0");
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new ManualPaymentError("LIMIT_EXCEEDED", "Balance exceeds the supported limit");
  return Number(value);
}

/**
 * Reserve the receipt row before writing the blob.
 *
 * A top-up is stored before it is reviewed, so the reservation, the receipt
 * hash, and the request key are one transaction. Only one top-up may be open at
 * a time: an abandoned upload reservation older than the storage timeout is
 * discarded first so it cannot block the account forever.
 */
async function reserve(id: string, input: ValidatedManualPaymentSubmitInput): Promise<PaymentRow> {
  const receiptHash = hash(input.receipt.data);
  const fingerprint = hash(
    JSON.stringify([
      input.amountMinor,
      input.method,
      input.reference,
      receiptHash,
      input.receipt.mimeType,
      input.receipt.originalName,
    ]),
  );
  const staleBefore = new Date(Date.now() - STALE_UPLOAD_MS);
  const { row, abandonedReceiptKeys } = await db.transaction(async (transaction) => {
    await requireActor(transaction, id);
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"manual-owner:" + id}, 0))`,
    );
    const [existing] = await transaction
      .select()
      .from(manualPayments)
      .where(and(eq(manualPayments.ownerId, id), eq(manualPayments.requestKey, input.requestKey)))
      .limit(1);
    if (existing) {
      if (existing.requestFingerprint !== fingerprint)
        throw new ManualPaymentError(
          "CONFLICT",
          "Submission key was already used for a different payment",
        );
      return { row: existing, abandonedReceiptKeys: [] as string[] };
    }
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"manual-receipt:" + receiptHash}, 0))`,
    );
    const [duplicateReceipt] = await transaction
      .select()
      .from(manualPayments)
      .where(eq(manualPayments.receiptHash, receiptHash))
      .limit(1);
    if (duplicateReceipt) {
      // A browser refresh can lose the submission key after reserving the blob.
      // Only the same owner and unchanged payment can resume an unfinished upload;
      // the original payment id/key are retained and completed receipts stay unique.
      if (
        duplicateReceipt.ownerId === id &&
        duplicateReceipt.status === "uploading" &&
        duplicateReceipt.requestFingerprint === fingerprint
      )
        return { row: duplicateReceipt, abandonedReceiptKeys: [] as string[] };
      throw new ManualPaymentError("CONFLICT", "This receipt has already been submitted");
    }
    const abandoned = await transaction
      .delete(manualPayments)
      .where(
        and(
          eq(manualPayments.ownerId, id),
          eq(manualPayments.status, "uploading"),
          lt(manualPayments.createdAt, staleBefore),
        ),
      )
      .returning({ receiptKey: manualPayments.receiptKey });
    const owned = await transaction
      .select({ status: manualPayments.status })
      .from(manualPayments)
      .where(eq(manualPayments.ownerId, id))
      .limit(MAX_MANUAL_RECEIPTS_PER_OWNER + 1);
    if (
      owned.length >= MAX_MANUAL_RECEIPTS_PER_OWNER ||
      owned.filter((row) => row.status === "pending" || row.status === "uploading").length >=
        MAX_MANUAL_PENDING
    ) {
      throw new ManualPaymentError(
        "LIMIT_EXCEEDED",
        "Wait for your pending top-up to be approved or rejected before sending another",
      );
    }
    const [row] = await transaction
      .insert(manualPayments)
      .values({
        ownerId: id,
        amountMinor: input.amountMinor,
        currency: "DZD",
        method: input.method,
        reference: input.reference || null,
        requestKey: input.requestKey,
        requestFingerprint: fingerprint,
        receiptKey: randomUUID(),
        receiptHash,
        receiptMimeType: input.receipt.mimeType,
        receiptOriginalName: input.receipt.originalName,
        receiptByteSize: input.receipt.data.byteLength,
      })
      .returning();
    if (!row) throw new Error("Manual payment reservation was not committed");
    return { row, abandonedReceiptKeys: abandoned.map((entry) => entry.receiptKey) };
  });
  for (const receiptKey of abandonedReceiptKeys)
    await deleteFile(receiptKey, AbortSignal.timeout(30_000)).catch(() => undefined);
  return row;
}

/** Durable reservations retain the blob key before I/O. Retrying the same payload resumes a crashed upload. */
async function storeReceipt(
  row: PaymentRow,
  input: ValidatedManualPaymentSubmitInput,
  signal: AbortSignal,
): Promise<void> {
  const existing = await getFile(row.receiptKey, signal);
  if (existing) {
    if (existing.byteLength === 0) {
      // A failed exclusive local write deliberately leaves a truncated file.
      // The caller locks this still-uploading row, so only its writer can repair it.
      await deleteFile(row.receiptKey, signal);
    } else {
      if (hash(existing) !== row.receiptHash) throw new Error("Reserved receipt contents changed");
      return;
    }
  }
  try {
    const stored = await putFile(
      input.receipt.data,
      row.receiptOriginalName,
      row.receiptMimeType,
      row.receiptKey,
      signal,
    );
    if (stored.storageKey !== row.receiptKey || stored.byteSize !== row.receiptByteSize)
      throw new Error("Storage changed reserved receipt metadata");
  } catch (error) {
    // A network error after object creation is ambiguous. Keep a complete receipt,
    // and never accept different bytes under the reserved key.
    const recovered = await getFile(row.receiptKey, signal);
    if (!recovered || hash(recovered) !== row.receiptHash) throw error;
  }
}

export const postgresManualPaymentRepository: ManualPaymentRepository = {
  async requireActor(id) {
    return await requireActor(db, id);
  },
  async balance(id) {
    return await db.transaction(async (transaction) => {
      await requireActor(transaction, id);
      return await balance(transaction, id);
    });
  },
  async list(id) {
    return await db.transaction(async (transaction) => {
      await requireActor(transaction, id);
      const rows = await transaction
        .select()
        .from(manualPayments)
        .where(and(eq(manualPayments.ownerId, id), ne(manualPayments.status, "uploading")))
        .orderBy(desc(manualPayments.createdAt), desc(manualPayments.id))
        .limit(100);
      return rows.map(paymentDto);
    });
  },
  async reviewQueue(id) {
    return await db.transaction(async (transaction) => {
      await requireActor(transaction, id, true);
      // The reviewer has to be able to match a transfer to a person, so the
      // account holder's email travels with the queue item.
      const rows = await transaction
        .select({ payment: manualPayments, ownerEmail: users.email })
        .from(manualPayments)
        .innerJoin(users, eq(users.id, manualPayments.ownerId))
        .where(eq(manualPayments.status, "pending"))
        .orderBy(asc(manualPayments.createdAt), asc(manualPayments.id))
        .limit(100);
      return rows.map((row) => ({ ...paymentDto(row.payment), ownerEmail: row.ownerEmail }));
    });
  },
  async submit(id, input) {
    const reserved = await reserve(id, input);
    if (reserved.status !== "uploading") return paymentDto(reserved);
    return await db.transaction(async (transaction) => {
      await requireActor(transaction, id);
      const [locked] = await transaction
        .select()
        .from(manualPayments)
        .where(and(eq(manualPayments.id, reserved.id), eq(manualPayments.ownerId, id)))
        .limit(1)
        .for("update");
      if (!locked) throw new Error("Manual payment reservation disappeared");
      if (locked.status !== "uploading") return paymentDto(locked);
      const signal = AbortSignal.timeout(30_000);
      await storeReceipt(locked, input, signal);
      signal.throwIfAborted();
      const [ready] = await transaction
        .update(manualPayments)
        .set({ status: "pending" })
        .where(
          and(
            eq(manualPayments.id, reserved.id),
            eq(manualPayments.ownerId, id),
            eq(manualPayments.status, "uploading"),
          ),
        )
        .returning();
      if (ready) return paymentDto(ready);
      const [existing] = await transaction
        .select()
        .from(manualPayments)
        .where(and(eq(manualPayments.id, reserved.id), eq(manualPayments.ownerId, id)))
        .limit(1);
      if (!existing) throw new Error("Manual payment reservation disappeared");
      return paymentDto(existing);
    });
  },
  async receipt(id, paymentId) {
    const row = await db.transaction(async (transaction) => {
      const actor = await requireActor(transaction, id);
      const [payment] = await transaction
        .select()
        .from(manualPayments)
        .where(
          and(
            eq(manualPayments.id, paymentId),
            inArray(manualPayments.status, ["pending", "approved", "rejected"]),
            ...(actor.role === "admin" || actor.role === "superAdmin"
              ? []
              : [eq(manualPayments.ownerId, id)]),
          ),
        )
        .limit(1);
      if (!payment) throw new ManualPaymentError("NOT_FOUND", "Payment receipt was not found");
      return payment;
    });
    const data = await getFile(row.receiptKey, AbortSignal.timeout(30_000));
    if (!data || data.byteLength !== row.receiptByteSize || hash(data) !== row.receiptHash)
      throw new Error("Payment receipt is unavailable or changed");
    // Recheck after external I/O so suspension/revocation during retrieval fails closed.
    const current = await requireActor(db, id);
    if (current.id !== row.ownerId && current.role !== "admin" && current.role !== "superAdmin")
      throw new ManualPaymentError("NOT_FOUND", "Payment receipt was not found");
    return { data, mimeType: row.receiptMimeType, originalName: row.receiptOriginalName };
  },
  async review(id, input) {
    return await reviewManualPayment(id, input);
  },
};

/**
 * Review a top-up request.
 *
 * The approval and the wallet credit are one transaction: a failure to credit
 * rolls the approval back, so an approved receipt always has a ledger entry.
 * Approval no longer grants a plan; the customer spends the credit later.
 */
async function reviewManualPayment(
  id: string,
  input: ManualPaymentReviewInput,
): Promise<ManualPayment> {
  return await db.transaction(async (transaction) => {
    await requireActor(transaction, id, true);
    const [payment] = await transaction
      .select()
      .from(manualPayments)
      .where(eq(manualPayments.id, input.id))
      .limit(1)
      .for("update");
    if (!payment || payment.status === "uploading")
      throw new ManualPaymentError("NOT_FOUND", "Payment was not found");
    if (payment.ownerId === id)
      throw new ManualPaymentError("FORBIDDEN", "You cannot review your own payment");
    if (payment.status !== "pending") {
      if (payment.status === input.decision) return paymentDto(payment);
      throw new ManualPaymentError("CONFLICT", "Payment has already been reviewed");
    }
    if (input.decision === "approved") {
      await transaction.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${"manual-owner:" + payment.ownerId}, 0))`,
      );
      const currentBalance = await balance(transaction, payment.ownerId);
      if (!Number.isSafeInteger(currentBalance + payment.amountMinor))
        throw new ManualPaymentError("LIMIT_EXCEEDED", "Balance exceeds the supported limit");
      // Unique paymentId plus the locked payment row makes concurrent approvals credit once.
      await transaction.insert(manualCreditLedger).values({
        paymentId: payment.id,
        ownerId: payment.ownerId,
        amountMinor: payment.amountMinor,
        currency: "DZD",
        kind: "topup",
      });
      const [approved] = await transaction
        .update(manualPayments)
        .set({
          status: input.decision,
          reviewerId: id,
          reviewedAt: new Date(),
          reason: input.reason?.trim() || null,
        })
        .where(and(eq(manualPayments.id, payment.id), eq(manualPayments.status, "pending")))
        .returning();
      if (!approved) throw new Error("Manual payment review was not committed");
      return paymentDto(approved);
    }
    const [reviewed] = await transaction
      .update(manualPayments)
      .set({
        status: input.decision,
        reviewerId: id,
        reviewedAt: new Date(),
        reason: input.reason?.trim() || null,
      })
      .where(and(eq(manualPayments.id, payment.id), eq(manualPayments.status, "pending")))
      .returning();
    if (!reviewed) throw new Error("Manual payment review was not committed");
    return paymentDto(reviewed);
  });
}

/** The manual top-up store. Approval credits the wallet in the same transaction. */
export function createManualPaymentRepository(): ManualPaymentRepository {
  return postgresManualPaymentRepository;
}
