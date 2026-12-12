export const MANUAL_RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const MANUAL_RECEIPT_TYPES = ["image/png", "image/jpeg", "application/pdf"] as const;
export type ManualReceiptMimeType = (typeof MANUAL_RECEIPT_TYPES)[number];
/** The smallest top-up the rail accepts: 100 DZD. */
export const MIN_TOPUP_MINOR = 10_000;
/** The largest top-up the rail accepts: 1,000,000 DZD. */
export const MAX_TOPUP_MINOR = 100_000_000;
/** Amounts worth offering with one tap, in DZD minor units. */
export const TOPUP_PRESETS = [200_000, 500_000, 1_000_000, 2_000_000] as const;

/**
 * A receipt picked on the device, before it is read for upload.
 *
 * Mirrors the web `File` the picker hands over: name, size and type decide
 * validity, `uri` previews an image, and `lastModified` feeds the submission
 * fingerprint so a retry of the same file keeps the same request key.
 */
export interface ManualReceiptAsset {
  readonly name: string;
  readonly size: number;
  readonly mimeType: string;
  readonly uri: string;
  readonly lastModified: number;
  /** Web only (a data URL when present): lets a web upload skip a re-read. */
  readonly base64?: string;
}

/** The receipt as the API accepts it: base64 bytes plus its declared type. */
export interface ManualReceipt {
  base64: string;
  mimeType: ManualReceiptMimeType;
  originalName: string;
}

export interface ManualSubmitDraft {
  amountMinor: number;
  requestKey: string;
  method: string;
  reference?: string;
  receipt: ManualReceiptAsset;
}

export interface ManualReviewInput {
  id: string;
  decision: "approved" | "rejected";
  reason?: string;
}

/**
 * Read an amount the customer typed, in DZD.
 *
 * The field is free text because a transfer can be any amount; the only rule
 * is the rail's range. Returns minor units, or null when the text is not an
 * amount this rail can accept.
 */
export function manualAmountMinor(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount >= MIN_TOPUP_MINOR && amount <= MAX_TOPUP_MINOR
    ? amount
    : null;
}

export function formatManualAmount(amountMinor: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "DZD" }).format(
    amountMinor / 100,
  );
}

/**
 * A payment timestamp in the same shape the settings screens use, so the
 * history and the review queue read dates identically.
 */
export function formatManualDateTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function manualReceiptAllowed(
  receipt: Pick<ManualReceiptAsset, "size" | "mimeType">,
): boolean {
  return (
    receipt.size > 0 &&
    receipt.size <= MANUAL_RECEIPT_MAX_BYTES &&
    MANUAL_RECEIPT_TYPES.some((mimeType) => mimeType === receipt.mimeType)
  );
}

export function isManualReceiptMimeType(value: string): value is ManualReceiptMimeType {
  return MANUAL_RECEIPT_TYPES.some((mimeType) => mimeType === value);
}

/** A short human size for the picked receipt ("1.2 MB"); the limit stays in bytes. */
export function formatReceiptSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Identifies one unchanged top-up payload. The submission key is kept while
 * the fingerprint is stable, so a retry after a dropped response cannot
 * create a second top-up; any edit mints a fresh key.
 */
export function manualPaymentFingerprint(draft: {
  amountMinor: number;
  method: string;
  reference?: string;
  receipt: Pick<ManualReceiptAsset, "name" | "size" | "lastModified">;
}): string {
  return JSON.stringify([
    draft.amountMinor,
    draft.method,
    draft.reference ?? "",
    draft.receipt.name,
    draft.receipt.size,
    draft.receipt.lastModified,
  ]);
}

/**
 * Filter the review queue by the account that submitted the transfer.
 *
 * The queue is already bounded by the server, so filtering happens on the
 * device: an administrator types an email (or an account id) and sees only
 * the matching receipts. Case is ignored so a pasted address always matches.
 */
export function filterManualReviewQueue<
  Item extends { ownerEmail: string | null; ownerId: string },
>(items: readonly Item[] | undefined, query: string): readonly Item[] | undefined {
  const needle = query.trim().toLowerCase();
  if (!items || !needle) return items;
  return items.filter((item) => (item.ownerEmail ?? item.ownerId).toLowerCase().includes(needle));
}
