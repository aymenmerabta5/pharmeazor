import * as React from "react";
import { Image, View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { ReceiptPreviewState } from "../types";
import { openManualReceipt } from "../receipt-file";

export function ManualReceiptView({
  state,
}: {
  readonly state: ReceiptPreviewState;
}): React.JSX.Element {
  const t = useTranslations("billing");
  const { preview, pending, failed, open, close } = state;
  const [opening, setOpening] = React.useState(false);

  async function download(): Promise<void> {
    if (!preview || opening) return;
    setOpening(true);
    try {
      await openManualReceipt({
        base64: preview.base64,
        mimeType: preview.mimeType,
        originalName: preview.name,
      });
      close();
    } catch {
      /* The preview stays open; the next press retries. */
    } finally {
      setOpening(false);
    }
  }

  return (
    <View className="gap-3">
      {preview ? (
        <>
          {preview.image ? (
            <Image
              source={{ uri: preview.uri }}
              accessibilityLabel={t("manualReceiptPreview")}
              resizeMode="contain"
              className="h-64 w-full rounded-lg"
            />
          ) : (
            <>
              <Text className="text-sm text-muted-foreground">{t("manualPdfHelp")}</Text>
              <Text className="text-sm font-medium" numberOfLines={1}>
                {preview.name}
              </Text>
            </>
          )}
          <View className="flex-row flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              isLoading={opening}
              disabled={opening}
              onPress={() => void download()}
            >
              <Text>{t("manualDownload")}</Text>
            </Button>
            <Button variant="ghost" size="sm" disabled={opening} onPress={close}>
              <Text>{t("manualCloseReceipt")}</Text>
            </Button>
          </View>
        </>
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          isLoading={pending}
          accessibilityState={{ busy: pending, disabled: pending }}
          onPress={open}
        >
          <Text>{pending ? t("manualLoadingReceipt") : t("manualViewReceipt")}</Text>
        </Button>
      )}
      {failed ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{t("manualReceiptFailed")}</AlertDescription>
        </Alert>
      ) : null}
    </View>
  );
}
