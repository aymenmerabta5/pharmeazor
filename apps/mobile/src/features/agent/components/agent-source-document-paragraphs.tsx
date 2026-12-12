import * as React from "react";
import { ScrollView, View } from "react-native";
import {
  annotationForParagraph,
  type DocumentParagraph,
  type DocumentTextSegment,
  type MobileAnnotation,
} from "../document-viewer";
import type { AnnotationEditorTarget } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";
import { AgentSourceDocumentParagraph } from "./agent-source-document-paragraph";

type RecordParagraphY = (
  start: number,
) => (event: { nativeEvent: { layout: { y: number } } }) => void;

/**
 * The scrollable paragraph list of the source text viewer: one block per
 * paragraph, each deciding its own interactivity from the annotations that
 * already mark it (or the editor targeting it). Scroll measurement and the
 * paragraph-press workflow stay with the text viewer that owns them.
 */
export function AgentSourceDocumentParagraphs({
  paragraphs,
  text,
  segments,
  annotations,
  annotationById,
  editor,
  annotateMode,
  copy,
  scrollRef,
  recordY,
  onParagraphPress,
}: {
  paragraphs: readonly DocumentParagraph[];
  text: string;
  segments: readonly DocumentTextSegment[];
  annotations: readonly MobileAnnotation[];
  annotationById: ReadonlyMap<string, MobileAnnotation>;
  editor: AnnotationEditorTarget | null;
  annotateMode: boolean;
  copy: ViewerCopy;
  scrollRef: React.RefObject<ScrollView | null>;
  recordY: RecordParagraphY;
  onParagraphPress: (paragraphText: string) => void;
}): React.JSX.Element {
  return (
    <ScrollView ref={scrollRef} className="max-h-80" contentContainerClassName="pb-2">
      <View>
        {paragraphs.map((paragraph) => {
          const existing = annotationForParagraph(paragraph.text, annotations);
          const isEditorTarget =
            editor?.mode === "create" && editor.quote === paragraph.text.trim();
          return (
            <AgentSourceDocumentParagraph
              key={paragraph.start}
              paragraph={paragraph}
              text={text}
              segments={segments.filter(
                (segment) => segment.start < paragraph.end && segment.end > paragraph.start,
              )}
              annotationById={annotationById}
              interactive={annotateMode || existing !== null || isEditorTarget}
              isEditorTarget={isEditorTarget}
              hint={annotateMode ? copy.annotateHint : copy.annotationEditAction}
              onLayout={recordY(paragraph.start)}
              onParagraphPress={onParagraphPress}
            />
          );
        })}
      </View>
    </ScrollView>
  );
}
