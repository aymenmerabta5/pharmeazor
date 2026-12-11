import type * as React from "react";
import { View } from "react-native";
import { Leaf } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * The pharmeazor leaf, drawn with the same Lucide glyph as the web app.
 *
 * `toneClassName` lets the same glyph sit on a light card or on the olive hero
 * without duplicating the geometry. Native SVG does not inherit the text
 * colour from a parent, so the stroke colour is resolved from the class name.
 */
export function LeafGlyph({
  size = 22,
  toneClassName = "text-mark-foreground",
  className,
}: {
  size?: number;
  toneClassName?: string;
  className?: string;
}): React.JSX.Element {
  const color = useResolveClassNames(toneClassName).color;
  return (
    <View accessible={false} className={cn("items-center justify-center", className)}>
      <Leaf size={size} color={color} strokeWidth={2.1} fill="none" />
    </View>
  );
}

export function BrandMark({
  size = "default",
  className,
}: {
  size?: "default" | "large";
  className?: string;
}): React.JSX.Element {
  const large = size === "large";
  return (
    <View
      accessible={false}
      className={cn(
        "shrink-0 items-center justify-center bg-mark",
        large ? "size-11 rounded-2xl" : "size-9 rounded-xl",
        className,
      )}
    >
      <LeafGlyph size={large ? 26 : 21} toneClassName="text-mark-foreground" />
    </View>
  );
}

export function BrandWordmark({
  size = "default",
}: {
  size?: "default" | "large";
}): React.JSX.Element {
  const large = size === "large";
  return (
    <View
      accessible
      accessibilityLabel="pharmeazor"
      style={{ direction: "ltr" }}
      className="shrink-0 flex-row items-center gap-2"
    >
      <BrandMark size={size} />
      <Text
        className={cn(
          "font-semibold tracking-tight text-primary",
          large ? "text-2xl" : "text-[17px]",
        )}
      >
        pharmeazor
      </Text>
    </View>
  );
}
