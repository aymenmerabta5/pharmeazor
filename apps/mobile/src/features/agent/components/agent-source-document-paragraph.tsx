import * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { DocumentParagraph, DocumentTextSegment, MobileAnnotation } from "../document-viewer";

/**
 * One paragraph block of the source text: its annotation/passage segments
 * clipped to the block, tappable when annotate mode or an existing
 * annotation makes it interactive. Pure presentation - the text viewer owns
 * segmentation, layout measurement and the paragraph-press workflow.
 */
export function AgentSourceDocumentParagraph({
  paragraph,
  text,
  segments,
  annotationById,
  interactive,
  isEditorTarget,
  hint,
  onLayout,
  onParagraphPress,
}: {
  paragraph: DocumentParagraph;
  text: string;
  segments: readonly DocumentTextSegment[];
  annotationById: ReadonlyMap<string, MobileAnnotation>;
  interactive: boolean;
  isEditorTarget: boolean;
  hint: string;
  onLayout: (event: { nativeEvent: { layout: { y: number } } }) => void;
  onParagraphPress: (paragraphText: string) => void;
}): React.JSX.Element {
  const content = (
    <Text style={{ writingDirection: "auto" }} className="text-sm leading-6 text-foreground/90">
      {segments.map((segment, index) => {
        const clipped = text.slice(
          Math.max(segment.start, paragraph.start),
          Math.min(segment.end, paragraph.end),
        );
        const annotation = segment.annotationId
          ? annotationById.get(segment.annotationId)
          : undefined;
        if (!annotation && !segment.isPassage) return clipped;
        const noteOnly = annotation?.kind === "note";
        return (
          <Text
            key={`${segment.start}-${index}`}
            style={annotation?.note || noteOnly ? { textDecorationLine: "underline" } : undefined}
            className={
              annotation
                ? noteOnly
                  ? "bg-warning/10 text-foreground"
                  : "bg-warning/40 text-foreground"
                : "bg-warning/30 text-foreground"
            }
          >
            {clipped}
          </Text>
        );
      })}
    </Text>
  );
  const className = `mb-3 rounded-lg${interactive ? " px-2 py-1 active:opacity-70" : ""}${
    isEditorTarget ? " border border-primary/50 bg-primary/5" : ""
  }`;
  return interactive ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: isEditorTarget }}
      accessibilityHint={hint}
      onLayout={onLayout}
      onPress={() => onParagraphPress(paragraph.text)}
      className={className}
    >
      {content}
    </Pressable>
  ) : (
    <View onLayout={onLayout} className={className}>
      {content}
    </View>
  );
}
