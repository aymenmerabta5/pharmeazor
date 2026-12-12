import * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { SourceDocumentAnnotations } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";

/**
 * The annotation panel of the open document: sync status, the annotate-mode
 * affordance, the "read as text" action on the inline PDF surface, and the
 * list of this device's annotations.
 *
 * Mirrors the web sheet's footer status (saved / saving / failed / count —
 * the count includes web-created marks this surface preserves but cannot
 * draw). Tapping a row scrolls its quote into view (switching an inline PDF
 * to its text variant first); the row's Edit action opens the editor. A
 * failed or not-yet-loaded sync is stated plainly: the items are safe on
 * this device (`annotationsPendingSync`) even when the server has not
 * confirmed them.
 */
export function AgentSourceDocumentAnnotations({
  annotations,
  copy,
  textSurfaceActive,
  canOpenInText,
  onOpenInText,
  onSelectAnnotation,
  onEditAnnotation,
}: {
  annotations: SourceDocumentAnnotations;
  copy: ViewerCopy;
  /** Paragraphs are on screen, so annotate mode can be offered. */
  textSurfaceActive: boolean;
  /** The inline PDF is showing; its text variant can be opened instead. */
  canOpenInText: boolean;
  onOpenInText: () => void;
  onSelectAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string) => void;
}): React.JSX.Element {
  const { loadState, count, saveState, items, pendingSync, annotateMode } = annotations;
  const status =
    saveState === "saving"
      ? copy.annotationsSaving
      : saveState === "error"
        ? copy.annotationsSaveFailed
        : pendingSync
          ? copy.annotationsPendingSync
          : saveState === "saved"
            ? copy.annotationsSaved
            : loadState === "ready" && count > 0
              ? copy.annotationsCount.replace("{count}", String(count))
              : copy.annotationsNote;
  return (
    <View className="mt-2 gap-2">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="shrink text-[11px] leading-4 text-muted-foreground">{status}</Text>
        <View className="flex-row flex-wrap items-center gap-2">
          {textSurfaceActive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.annotate}
              accessibilityState={{ selected: annotateMode }}
              onPress={annotations.toggleAnnotateMode}
              className={`min-h-11 justify-center rounded-md border px-3 active:opacity-70 ${
                annotateMode ? "border-primary/60 bg-primary/10" : "border-border"
              }`}
            >
              <Text className="text-xs font-medium text-foreground">{copy.annotate}</Text>
            </Pressable>
          ) : null}
          {canOpenInText ? (
            <Pressable
              accessibilityRole="button"
              onPress={onOpenInText}
              className="min-h-11 justify-center rounded-md border border-border px-3 active:opacity-70"
            >
              <Text className="text-xs font-medium text-foreground">
                {copy.annotationOpenInText}
              </Text>
            </Pressable>
          ) : null}
          {loadState === "ready" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: saveState === "saving" }}
              disabled={saveState === "saving"}
              onPress={annotations.saveAnnotations}
              className="min-h-11 justify-center rounded-md border border-border px-3 active:opacity-70"
            >
              <Text className="text-xs font-medium text-foreground">{copy.annotationsSave}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {annotateMode && textSurfaceActive ? (
        <Text className="text-[11px] leading-4 text-muted-foreground">{copy.annotateHint}</Text>
      ) : null}
      {items.length > 0 ? (
        <View className="gap-1">
          <Text className="text-xs font-medium text-foreground">{copy.annotationsTitle}</Text>
          <ScrollView className="max-h-60" nestedScrollEnabled contentContainerClassName="gap-1">
            {items.map((item) => (
              <View
                key={item.id}
                className="flex-row items-start justify-between gap-2 rounded-lg border border-border/70 px-3 py-2"
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSelectAnnotation(item.id)}
                  className="min-h-11 shrink justify-center active:opacity-70"
                >
                  <Text
                    numberOfLines={2}
                    style={{ writingDirection: "auto" }}
                    className="text-xs leading-5 text-foreground/90"
                  >
                    {item.quote}
                  </Text>
                  <Text className="text-[11px] leading-4 text-muted-foreground">
                    {item.kind === "highlight"
                      ? copy.annotationHighlight
                      : copy.annotationNoteLabel}
                    {item.note ? ` · ${item.note}` : ""}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.annotationEditAction}
                  onPress={() => onEditAnnotation(item.id)}
                  className="min-h-11 justify-center active:opacity-70"
                >
                  <Text className="text-xs font-medium text-primary">
                    {copy.annotationEditAction}
                  </Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : (
        <Text className="text-[11px] leading-4 text-muted-foreground">{copy.annotationEmpty}</Text>
      )}
    </View>
  );
}
