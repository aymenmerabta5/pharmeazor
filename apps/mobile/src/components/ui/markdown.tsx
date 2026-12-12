import * as React from "react";
import { Linking, View } from "react-native";
import { Text } from "./text";
import { cn } from "@/lib/utils";

type InlineNode =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "code"; readonly text: string }
  | { readonly type: "strong"; readonly children: readonly InlineNode[] }
  | { readonly type: "emphasis"; readonly children: readonly InlineNode[] }
  | { readonly type: "link"; readonly text: string; readonly url: string };

type Block =
  | { readonly type: "paragraph"; readonly text: string }
  | { readonly type: "heading"; readonly level: number; readonly text: string }
  | { readonly type: "code"; readonly code: string }
  | {
      readonly type: "list";
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly string[];
    }
  | { readonly type: "quote"; readonly text: string };

const FENCE = /^\s*(```|~~~)\s*([A-Za-z0-9_+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const UNORDERED_ITEM = /^\s*[-*+]\s+(.*)$/;
const ORDERED_ITEM = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function openLink(url: string): void {
  if (!isHttpUrl(url)) return;
  void Linking.openURL(url).catch(() => undefined);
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
function parseInline(input: string): InlineNode[] {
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

/** Block Markdown: headings, lists, quotes, fences and paragraphs. */
function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flushParagraph();
      const marker = fence[1]!;
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.trimStart().startsWith(marker)) {
        code.push(lines[index]!);
        index += 1;
      }
      // An unterminated fence is an answer still streaming; the rest is code.
      index += 1;
      blocks.push({ type: "code", code: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      index += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({ type: "heading", level: heading[1]!.length, text: heading[2]!.trim() });
      index += 1;
      continue;
    }
    const ordered = ORDERED_ITEM.exec(line);
    const unordered = ordered ? null : UNORDERED_ITEM.exec(line);
    if (ordered || unordered) {
      flushParagraph();
      const isOrdered = ordered !== null;
      const start = isOrdered ? Number(ordered[1]) : 0;
      const items: string[] = [];
      while (index < lines.length) {
        const next = isOrdered
          ? ORDERED_ITEM.exec(lines[index]!)
          : UNORDERED_ITEM.exec(lines[index]!);
        if (!next) break;
        items.push((isOrdered ? next[2] : next[1])!.trim());
        index += 1;
      }
      blocks.push({ type: "list", ordered: isOrdered, start, items });
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      flushParagraph();
      blocks.push({ type: "quote", text: quote[1]!.trim() });
      index += 1;
      continue;
    }
    paragraph.push(line.trim());
    index += 1;
  }
  flushParagraph();
  return blocks;
}

function renderInline(nodes: readonly InlineNode[], prefix = "inline"): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}-${index}`;
    switch (node.type) {
      case "text":
        return node.text;
      case "code":
        return (
          <Text key={key} className="font-mono text-[13px] text-foreground">
            {node.text}
          </Text>
        );
      case "strong":
        return (
          <Text key={key} className="font-semibold">
            {renderInline(node.children, key)}
          </Text>
        );
      case "emphasis":
        return (
          <Text key={key} className="italic">
            {renderInline(node.children, key)}
          </Text>
        );
      case "link":
        return isHttpUrl(node.url) ? (
          <Text
            key={key}
            accessibilityRole="link"
            className="text-primary underline"
            onPress={() => openLink(node.url)}
          >
            {node.text}
          </Text>
        ) : (
          <Text key={key}>{node.text}</Text>
        );
    }
  });
}

function BlockView({ block, textClassName }: { block: Block; textClassName?: string }) {
  switch (block.type) {
    case "heading": {
      const size = block.level === 1 ? "text-lg" : block.level === 2 ? "text-base" : "text-[15px]";
      return (
        <Text accessibilityRole="header" className={cn("mt-1 font-semibold text-foreground", size)}>
          {renderInline(parseInline(block.text))}
        </Text>
      );
    }
    case "code":
      return (
        <View className="rounded-lg border border-border/60 bg-secondary/40 p-3">
          <Text className="font-mono text-xs leading-5 text-foreground">{block.code || " "}</Text>
        </View>
      );
    case "list":
      return (
        <View className="gap-1">
          {block.items.map((item, index) => (
            <View key={index} className="flex-row gap-2">
              <Text className={cn("text-[15px] leading-6 text-foreground", textClassName)}>
                {block.ordered ? `${block.start + index}.` : "•"}
              </Text>
              <Text
                className={cn(
                  "min-w-0 flex-1 text-[15px] leading-6 text-foreground",
                  textClassName,
                )}
              >
                {renderInline(parseInline(item))}
              </Text>
            </View>
          ))}
        </View>
      );
    case "quote":
      return (
        <View className="border-s-2 border-border ps-3">
          <Text className={cn("text-[15px] leading-6 text-muted-foreground italic", textClassName)}>
            {renderInline(parseInline(block.text))}
          </Text>
        </View>
      );
    case "paragraph":
      return (
        <Text className={cn("text-[15px] leading-6 text-foreground", textClassName)}>
          {renderInline(parseInline(block.text))}
        </Text>
      );
  }
}

/**
 * A small native Markdown renderer for assistant answers.
 *
 * It covers what answers actually contain, headings, bold/italic, lists,
 * quotes, inline code, links and fenced code, and degrades to plain text for
 * anything else. `className` restyles the running body copy, not headings or
 * code, so a compact context can shrink paragraphs without breaking hierarchy.
 */
export function Markdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}): React.JSX.Element {
  const blocks = React.useMemo(() => parseBlocks(text), [text]);
  return (
    <View className="gap-1.5">
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} textClassName={className} />
      ))}
    </View>
  );
}
