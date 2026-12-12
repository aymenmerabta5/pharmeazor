import * as React from "react";
import { Linking, View } from "react-native";
import { Text } from "./text";
import { cn } from "@/lib/utils";
import { isHttpUrl, parseInline, type InlineNode } from "./markdown-inline";
import { parseBlocks, type Block } from "./markdown-blocks";

function openLink(url: string): void {
  if (!isHttpUrl(url)) return;
  void Linking.openURL(url).catch(() => undefined);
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
