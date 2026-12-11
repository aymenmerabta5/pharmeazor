"use client";
import * as React from "react";
import { findPassageAnchor } from "../document-viewer";

/**
 * A text/markdown source document, scrolled as text, never interpreted as
 * layout.
 *
 * When the reader opened it from a passage, that passage is located in the
 * served text and marked; the mark is scrolled into view once. A passage that
 * cannot be located (a truncated chunk, a different document version) is simply
 * absent: the viewer never guesses a position. Whether the text is the original
 * or the extracted fallback is decided above, by the body's banner.
 */
export function DocumentText({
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
  const markRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    if (!anchor) return;
    markRef.current?.scrollIntoView({ block: "center" });
  }, [anchor]);

  return (
    <div className="h-full overflow-y-auto p-5">
      <pre
        className="whitespace-pre-wrap font-sans text-sm leading-6 text-foreground/90 [overflow-wrap:anywhere]"
        dir="auto"
      >
        {anchor ? text.slice(0, anchor.start) : text}
        {anchor ? (
          <mark
            ref={markRef}
            className="rounded-sm bg-warning/30 px-0.5 text-foreground outline outline-1 outline-warning/50"
          >
            {text.slice(anchor.start, anchor.end)}
          </mark>
        ) : null}
        {anchor ? text.slice(anchor.end) : null}
      </pre>
    </div>
  );
}
