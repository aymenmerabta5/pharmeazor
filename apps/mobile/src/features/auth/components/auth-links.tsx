import type * as React from "react";
import { Pressable, View } from "react-native";
import { Link } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type AuthHref = React.ComponentProps<typeof Link>["href"];

function BackChevron(): React.JSX.Element {
  const color = useResolveClassNames("text-muted-foreground").color;
  return (
    <View accessible={false} className="size-4 items-center justify-center rtl:rotate-180">
      <ChevronLeft size={16} strokeWidth={2} color={color} />
    </View>
  );
}

/** The quiet back row with an arrow; defaults to the marketing home. */
export function AuthBackLink({
  label,
  href = "/",
}: {
  label: string;
  href?: AuthHref;
}): React.JSX.Element {
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="button"
        className="flex min-h-11 flex-row items-center gap-2 self-start rounded-md active:opacity-70"
      >
        <BackChevron />
        <Text className="text-sm text-muted-foreground">{label}</Text>
      </Pressable>
    </Link>
  );
}

/** A plain text link; auth screens use these instead of rows of ghost buttons. */
export function AuthTextLink({
  href,
  label,
  tone = "muted",
  className,
}: {
  href: AuthHref;
  label: string;
  tone?: "muted" | "primary";
  className?: string;
}): React.JSX.Element {
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="button"
        className={cn("min-h-11 justify-center active:opacity-70", className)}
      >
        <Text
          className={cn(
            "text-sm",
            tone === "primary" ? "font-medium text-primary" : "text-muted-foreground",
          )}
        >
          {label}
        </Text>
      </Pressable>
    </Link>
  );
}
