export type InlineNode =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "code"; readonly text: string }
  | { readonly type: "strong"; readonly children: readonly InlineNode[] }
  | { readonly type: "emphasis"; readonly children: readonly InlineNode[] }
  | { readonly type: "link"; readonly text: string; readonly url: string };

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** Where an emphasis marker really closes: not before a space, not inside a word. */
function emphasisEnd(input: string, marker: string, from: number): number {
  let end = input.indexOf(marker, from);
  while (end !== -1) {
    // A single marker that is half of a double one belongs to the inner span.
    const paired = marker.length === 1 && (input[end - 1] === marker || input[end + 1] === marker);
    const closesWord = marker === "_" && /\w/.test(input[end + marker.length] ?? "");
    if (!paired && input[end - 1] !== " " && !closesWord) return end;
    end = input.indexOf(marker, end + marker.length);
  }
  return -1;
}

/**
 * Inline Markdown: bold, italic, inline code and links.
 *
 * The scanner only opens a marker followed by real content and only closes it
 * before one, so arithmetic such as `2 * 3 * 4` stays literal and an underscore
 * inside an identifier is not italics. Anything it does not understand is kept
 * as text, which is also what a half-streamed answer needs.
 */
export function parseInline(input: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let buffer = "";
  const flush = (): void => {
    if (!buffer) return;
    nodes.push({ type: "text", text: buffer });
    buffer = "";
  };
  let index = 0;
  while (index < input.length) {
    const char = input[index]!;
    if (char === "`") {
      const end = input.indexOf("`", index + 1);
      if (end > index + 1) {
        flush();
        nodes.push({ type: "code", text: input.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }
    const intrawordUnderscore = char === "_" && index > 0 && /\w/.test(input[index - 1]!);
    if (
      (char === "*" || char === "_") &&
      !intrawordUnderscore &&
      input[index + 1] &&
      input[index + 1] !== " "
    ) {
      const marker = input.startsWith(char + char, index) ? char + char : char;
      const end = emphasisEnd(input, marker, index + marker.length);
      if (end > index + marker.length) {
        flush();
        const children = parseInline(input.slice(index + marker.length, end));
        nodes.push(
          marker.length === 2 ? { type: "strong", children } : { type: "emphasis", children },
        );
        index = end + marker.length;
        continue;
      }
    }
    if (char === "[") {
      const close = input.indexOf("](", index + 1);
      const end = close === -1 ? -1 : input.indexOf(")", close + 2);
      if (close !== -1 && end !== -1) {
        flush();
        nodes.push({
          type: "link",
          text: input.slice(index + 1, close),
          url: input.slice(close + 2, end),
        });
        index = end + 1;
        continue;
      }
    }
    buffer += char;
    index += 1;
  }
  flush();
  return nodes;
}
