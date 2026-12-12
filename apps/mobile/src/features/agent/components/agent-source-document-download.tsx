import * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { MobileDocumentPresentation, SourceServedAs } from "../document-viewer";
import type { ViewerCopy } from "../viewer-copy";

/** One download action, labelled by what it really serves. */
function DownloadAction({
  label,
  fileName,
  primary,
  busy,
  onPress,
}: {
  label: string;
  fileName: string | null;
  primary: boolean;
  busy: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={fileName ? `${label}: ${fileName}` : label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      className={
        primary
          ? "min-h-11 justify-center rounded-md bg-primary px-3 active:opacity-70"
          : "min-h-11 justify-center rounded-md border border-border px-3 active:opacity-70"
      }
    >
      <Text
        className={
          primary
            ? "text-xs font-medium text-primary-foreground"
            : "text-xs font-medium text-foreground"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The downloads the viewer offers for what it shows: the original is primary,
 * the clean Markdown is a separate, useful secondary for binary originals, and
 * the extracted fallback is only ever downloaded as itself. When the served
 * form is unknown, the generic route download is offered instead of naming a
 * form that cannot be proven.
 */
export function AgentSourceDocumentDownloads({
  presentation,
  fileName,
  copy,
  busy,
  onDownload,
}: {
  presentation: MobileDocumentPresentation;
  fileName: string | null;
  copy: ViewerCopy;
  busy: boolean;
  onDownload: (variant?: SourceServedAs) => void;
}): React.JSX.Element {
  const variants: (SourceServedAs | null)[] = [
    presentation.primaryDownload,
    presentation.secondaryDownload,
  ].filter((variant, index, all) => variant !== null && all.indexOf(variant) === index);
  if (variants.length === 0) variants.push(null);
  return (
    <View className="mt-1 flex-row flex-wrap gap-2">
      {variants.map((variant, index) => (
        <DownloadAction
          key={variant ?? "generic"}
          label={
            variant === "original"
              ? copy.downloadOriginal
              : variant === "extracted"
                ? copy.downloadExtracted
                : copy.downloadGeneric
          }
          fileName={fileName}
          primary={index === 0}
          busy={busy}
          onPress={() => onDownload(variant ?? undefined)}
        />
      ))}
    </View>
  );
}
