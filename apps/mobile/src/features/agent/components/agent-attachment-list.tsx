import type * as React from "react";
import { Image, Pressable, View } from "react-native";
import { FileText, X } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { AgentAttachment } from "../use-agent-attachments";

/**
 * The files staged above the prompt, including the ones that cannot be sent.
 *
 * Mirrors the web attachment list: an image preview or a file glyph, the
 * name, the rejection reason when staging refused the file, and a remove
 * control. Ready files send inline with the next prompt; refused files stay
 * visible until the reader removes them.
 */
export function AgentAttachmentList({
  files,
  onRemove,
  t,
}: {
  files: readonly AgentAttachment[];
  onRemove(id: string): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  const iconColor = useResolveClassNames("text-muted-foreground").color;
  const removeIconColor = useResolveClassNames("text-muted-foreground").color;
  if (files.length === 0) return null;
  const errorText = (item: AgentAttachment): string | null => {
    switch (item.error) {
      case "empty":
        return t("attachmentEmpty", { name: item.name });
      case "tooLarge":
        return t("attachmentTooLarge", { name: item.name });
      case "unsupported":
        return t("attachmentUnsupported", { name: item.name });
      case "tooMany":
        return t("attachmentTooMany");
      case "totalTooLarge":
        return t("attachmentTotalTooLarge");
      default:
        return null;
    }
  };
  return (
    <View
      accessibilityLabel={t("attachmentLabel")}
      className="flex-row flex-wrap gap-1.5 px-1 pt-1"
    >
      {files.map((item) => {
        const error = errorText(item);
        const name = item.name || t("attachmentFallback");
        return (
          <View
            key={item.id}
            className={
              "flex-row items-start gap-1.5 rounded-lg border py-1 pe-1 ps-2 " +
              (error ? "border-destructive/40 bg-destructive/5" : "border-border/80 bg-muted/60")
            }
          >
            {item.previewUrl ? (
              <Image
                source={{ uri: item.previewUrl }}
                accessibilityIgnoresInvertColors
                className="mt-0.5 size-5 shrink-0 rounded"
                resizeMode="cover"
              />
            ) : (
              <FileText size={14} color={iconColor} style={{ marginTop: 2 }} />
            )}
            <View className="min-w-0 flex-1 py-0.5">
              <Text
                numberOfLines={1}
                className={"text-xs leading-5 " + (error ? "text-destructive" : "text-foreground")}
              >
                {name}
              </Text>
              {error ? (
                <Text className="text-[11px] leading-4 text-destructive">{error}</Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("attachmentRemove", { name })}
              hitSlop={8}
              onPress={() => onRemove(item.id)}
              className="size-8 shrink-0 items-center justify-center rounded active:bg-foreground/10"
            >
              <X size={14} color={removeIconColor} />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}
