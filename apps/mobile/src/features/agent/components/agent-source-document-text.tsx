import * as React from "react";
import { ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import {
  findPassageAnchor,
  findQuoteAnchor,
  passageRevealQuotes,
  segmentDocumentText,
  splitDocumentParagraphs,
  type MobileAnnotation,
} from "../document-viewer";
import type { AnnotationEditorTarget } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";
import { AgentSourceDocumentParagraphs } from "./agent-source-document-paragraphs";

/**
 * The annotation surface the text viewer needs from the workflow.
 *
 * Shared by the text viewer and the extracted-text PDF fallback so both
 * render highlights and paragraph targeting identically.
 */
export interface SourceDocumentAnnotationSurface {
  readonly annotations: readonly MobileAnnotation[];
  readonly annotateMode: boolean;
  readonly editor: AnnotationEditorTarget | null;
  readonly focusAnnotationId: string | null;
  readonly onParagraphPress: (paragraphText: string) => void;
}

/**
 * The served text with the clicked passage marked, mobile annotations
 * highlighted by quote, and paragraph-tap targeting for new annotations.
 *
 * The document renders as paragraph blocks (blank-line split) so a tap can
 * target one paragraph — never a fragile free-form selection. Annotations
 * are segmented spans over the full text ({@link segmentDocumentText}); the
 * passage mark keeps its place underneath them. When annotate mode is on,
 * tapping a plain paragraph starts a new annotation; tapping a paragraph
 * that already carries one opens its editor. A list tap scrolls the block
 * holding the quote into view; a passage that cannot be located is not
 * marked — the viewer never guesses.
 */
export function AgentSourceDocumentText({
  text,
  passage,
  passageNotFound,
  copy,
  annotations,
  annotateMode,
  editor,
  focusAnnotationId,
  onParagraphPress,
}: {
  text: string;
  passage: string | null;
  /** Shown when a passage was asked for and no quote in the sequence matched. */
  passageNotFound?: string;
  copy: ViewerCopy;
} & SourceDocumentAnnotationSurface): React.JSX.Element {
  const anchor = React.useMemo(() => {
    if (!passage) return null;
    for (const quote of passageRevealQuotes(passage)) {
      const found = findPassageAnchor(text, quote);
      if (found) return found;
    }
    return null;
  }, [passage, text]);
  const paragraphs = React.useMemo(() => splitDocumentParagraphs(text), [text]);
  const segments = React.useMemo(
    () => segmentDocumentText(text, annotations, anchor),
    [annotations, anchor, text],
  );
  const annotationById = React.useMemo(
    () => new Map(annotations.map((annotation) => [annotation.id, annotation])),
    [annotations],
  );

  const scrollRef = React.useRef<ScrollView>(null);
  const [paragraphY, setParagraphY] = React.useState<Readonly<Record<number, number>>>({});
  const scrolledToRef = React.useRef<string | null>(null);
  const scrollToOffset = React.useCallback(
    (offset: number): void => {
      const paragraph = paragraphs.find(
        (candidate) => offset >= candidate.start && offset < candidate.end,
      );
      if (!paragraph) return;
      const y = paragraphY[paragraph.start];
      if (y === undefined) return;
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 48), animated: false });
    },
    [paragraphY, paragraphs],
  );

  // Land on the clicked passage once its paragraph has been laid out.
  React.useEffect(() => {
    if (anchor) scrollToOffset(anchor.start);
  }, [anchor, scrollToOffset]);

  // A list tap scrolls to the annotation quote (once per focus request).
  React.useEffect(() => {
    if (!focusAnnotationId || scrolledToRef.current === focusAnnotationId) return;
    const annotation = annotationById.get(focusAnnotationId);
    if (!annotation) return;
    const found = findQuoteAnchor(text, annotation.quote);
    if (!found) return;
    const paragraph = paragraphs.find(
      (candidate) => found.start >= candidate.start && found.start < candidate.end,
    );
    if (!paragraph || paragraphY[paragraph.start] === undefined) return;
    scrolledToRef.current = focusAnnotationId;
    scrollToOffset(found.start);
  }, [annotationById, focusAnnotationId, paragraphs, paragraphY, scrollToOffset, text]);

  const recordY = React.useCallback(
    (start: number) => (event: { nativeEvent: { layout: { y: number } } }) => {
      const y = event.nativeEvent.layout.y;
      setParagraphY((previous) => (previous[start] === y ? previous : { ...previous, [start]: y }));
    },
    [],
  );

  return (
    <View>
      <AgentSourceDocumentParagraphs
        paragraphs={paragraphs}
        text={text}
        segments={segments}
        annotations={annotations}
        annotationById={annotationById}
        editor={editor}
        annotateMode={annotateMode}
        copy={copy}
        scrollRef={scrollRef}
        recordY={recordY}
        onParagraphPress={onParagraphPress}
      />
      {passage && !anchor && passageNotFound ? (
        <Text
          accessibilityLiveRegion="polite"
          className="mt-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-5 text-warning"
        >
          {passageNotFound}
        </Text>
      ) : null}
    </View>
  );
}
