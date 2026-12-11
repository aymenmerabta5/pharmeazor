import * as React from "react";
import { ScrollView } from "react-native";
import { Text } from "@/components/ui/text";
import { findPassageAnchor } from "../document-viewer";

/**
 * The served text with the clicked passage marked and scrolled into view.
 *
 * The mark is a nested Text so the document keeps its inline flow; its layout
 * position drives the scroll. A passage that cannot be located is simply not
 * marked: the viewer never guesses.
 */
export function AgentSourceDocumentText({
  text,
  passage,
}: {
  text: string;
  passage: string | null;
}): React.JSX.Element {
  const anchor = React.useMemo(
    () => (passage ? findPassageAnchor(text, passage) : null),
    [passage, text],
  );
  const scrollRef = React.useRef<ScrollView>(null);
  const [markY, setMarkY] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (markY === null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, markY - 48), animated: false });
  }, [markY]);

  return (
    <ScrollView ref={scrollRef} className="max-h-80" contentContainerClassName="pb-2">
      <Text style={{ writingDirection: "auto" }} className="text-sm leading-6 text-foreground/90">
        {anchor ? text.slice(0, anchor.start) : text}
        {anchor ? (
          <Text
            onLayout={(event) => setMarkY(event.nativeEvent.layout.y)}
            className="bg-warning/30 text-foreground"
          >
            {text.slice(anchor.start, anchor.end)}
          </Text>
        ) : null}
        {anchor ? text.slice(anchor.end) : null}
      </Text>
    </ScrollView>
  );
}
