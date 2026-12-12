import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Linking, Platform } from "react-native";
import type { ManualReceipt } from "./model";

function safeReceiptName(name: string): string {
  const cleaned = name.replace(/[/\\?%*:|"<>]/g, "_").trim();
  return cleaned.length > 0 ? cleaned : "receipt";
}

/**
 * Open a fetched receipt outside the app: the share sheet on native, the
 * browser's own download for a data URL on web.
 *
 * Native writes the bytes into the cache first (the OS reclaims it later);
 * the file is named after the original receipt so the receiving app shows
 * the name the customer uploaded.
 */
export async function openManualReceipt(receipt: ManualReceipt): Promise<boolean> {
  if (Platform.OS === "web") {
    await Linking.openURL(`data:${receipt.mimeType};base64,${receipt.base64}`);
    return true;
  }
  const directory = new Directory(Paths.cache, "manual-receipts");
  directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, safeReceiptName(receipt.originalName));
  file.write(receipt.base64, { encoding: "base64" });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: receipt.mimeType,
      dialogTitle: receipt.originalName,
    });
    return true;
  }
  await Linking.openURL(file.uri);
  return true;
}
