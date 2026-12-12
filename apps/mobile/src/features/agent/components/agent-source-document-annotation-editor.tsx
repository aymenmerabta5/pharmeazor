import * as React from "react";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { SourceDocumentAnnotations } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";

/**
 * The mobile annotation editor: the targeted quote, a highlight toggle, a
 * note field, and save/delete/cancel.
 *
 * A pure view over the annotations workflow: the form (owned by
 * `use-source-document-annotations`), the editor target and every action
 * arrive as props. Saving persists locally at once and reports the server
 * sync through the annotation panel's status line — this sheet never claims
 * more than the workflow confirmed.
 */
export function AgentSourceDocumentAnnotationEditor({
  annotations,
  copy,
}: {
  annotations: SourceDocumentAnnotations;
  copy: ViewerCopy;
}): React.JSX.Element | null {
  const common = useTranslations("common");
  const { editor, form, items } = annotations;
  if (!editor) return null;
  const quote =
    editor.mode === "create"
      ? editor.quote
      : (items.find((item) => item.id === editor.annotationId)?.quote ?? null);
  if (!quote) return null;

  return (
    <View className="mt-2 gap-3 rounded-xl border border-border/70 bg-secondary/30 p-3">
      <Text className="text-sm font-medium text-foreground">
        {editor.mode === "create" ? copy.annotationNewTitle : copy.annotationEditTitle}
      </Text>
      <Text
        numberOfLines={3}
        style={{ writingDirection: "auto" }}
        className="text-xs leading-5 text-muted-foreground"
      >
        {quote}
      </Text>
      <form.Field name="highlight">
        {(field) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.annotationHighlight}
            accessibilityState={{ checked: field.state.value }}
            onPress={() => field.handleChange(!field.state.value)}
            className="min-h-11 flex-row items-center justify-between active:opacity-70"
          >
            <Text className="text-sm text-foreground">{copy.annotationHighlight}</Text>
            <Text className="text-xs font-medium text-primary">
              {field.state.value ? common("yes") : common("no")}
            </Text>
          </Pressable>
        )}
      </form.Field>
      <form.Field name="note">
        {(field) => (
          <View className="gap-1">
            <Text className="text-xs font-medium text-foreground">{copy.annotationNoteLabel}</Text>
            <Input
              accessibilityLabel={copy.annotationNoteLabel}
              placeholder={copy.annotationNotePlaceholder}
              value={field.state.value}
              onChangeText={field.handleChange}
              multiline
              textAlignVertical="top"
              className="h-20 py-2"
            />
          </View>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.errors[0]}>
        {(error) =>
          typeof error === "string" && error ? (
            <Text accessibilityRole="alert" className="text-xs leading-5 text-destructive">
              {error}
            </Text>
          ) : null
        }
      </form.Subscribe>
      <View className="flex-row flex-wrap items-center gap-2">
        {editor.mode === "edit" ? (
          <Button
            variant="destructive"
            size="sm"
            onPress={() => annotations.deleteAnnotation(editor.annotationId)}
          >
            <Text>{copy.annotationDelete}</Text>
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onPress={annotations.closeEditor}>
          <Text>{common("cancel")}</Text>
        </Button>
        <Button size="sm" onPress={() => void form.handleSubmit()}>
          <Text>{common("save")}</Text>
        </Button>
      </View>
    </View>
  );
}
