import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { Platform } from "react-native";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import { orpc, orpcClient } from "@/lib/orpc";
import {
  isManualReceiptMimeType,
  manualReceiptAllowed,
  type ManualReceipt,
  type ManualReceiptAsset,
  type ManualReviewInput,
  type ManualSubmitDraft,
} from "./model";

export function secureManualRequestKey(): string {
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

function base64FromArrayBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

/**
 * Read a picked receipt into the base64 shape the API accepts.
 *
 * The web picker hands back base64 itself (as a data URL); a native pick is
 * a file URI whose bytes come from the filesystem. Either way the declared
 * type and size are checked before a byte is read, exactly as on web.
 */
export async function readManualReceipt(receipt: ManualReceiptAsset): Promise<ManualReceipt> {
  if (!manualReceiptAllowed(receipt) || !isManualReceiptMimeType(receipt.mimeType)) {
    throw new Error("MANUAL_RECEIPT_INVALID");
  }
  let base64: string;
  if (receipt.base64) {
    const comma = receipt.base64.indexOf(",");
    base64 =
      receipt.base64.startsWith("data:") && comma >= 0
        ? receipt.base64.slice(comma + 1)
        : receipt.base64;
  } else if (Platform.OS === "web") {
    const response = await fetch(receipt.uri);
    if (!response.ok) throw new Error("MANUAL_RECEIPT_READ_FAILED");
    base64 = base64FromArrayBuffer(await response.arrayBuffer());
  } else {
    base64 = await new File(receipt.uri).base64();
  }
  if (!base64) throw new Error("MANUAL_RECEIPT_READ_FAILED");
  return { base64, mimeType: receipt.mimeType, originalName: receipt.name };
}

async function refreshManualQueries(
  queryClient: QueryClient,
  isCurrent: () => boolean,
): Promise<void> {
  if (!isCurrent()) return;
  await Promise.allSettled([
    queryClient.invalidateQueries({
      queryKey: orpc.billing.manual.summary.key({ type: "query" }),
    }),
    queryClient.invalidateQueries({ queryKey: orpc.billing.manual.list.key({ type: "query" }) }),
    queryClient.invalidateQueries({
      queryKey: orpc.billing.manual.reviewQueue.key({ type: "query" }),
    }),
  ]);
}

export function useSubmitManualPayment() {
  const queryClient = useQueryClient();
  const mutation = useAuthOwnedMutation(
    async (draft: ManualSubmitDraft, isCurrent: () => boolean) => {
      const receipt = await readManualReceipt(draft.receipt);
      if (!isCurrent()) throw new Error("Payment request owner changed");
      const result = await orpcClient.billing.manual.submit({ ...draft, receipt });
      void refreshManualQueries(queryClient, isCurrent);
      return result;
    },
  );
  return {
    submit: mutation.run,
    error: mutation.error,
    isPending: mutation.isPending,
    isSuccess: mutation.isSuccess,
    reset: mutation.reset,
  };
}

export function useReviewManualPayment() {
  const queryClient = useQueryClient();
  const mutation = useAuthOwnedMutation(
    async (input: ManualReviewInput, isCurrent: () => boolean) => {
      const result = await orpcClient.billing.manual.review(input);
      void refreshManualQueries(queryClient, isCurrent);
      return result;
    },
  );
  return {
    review: mutation.run,
    data: mutation.data,
    error: mutation.error,
    isPending: mutation.isPending,
    reset: mutation.reset,
  };
}
