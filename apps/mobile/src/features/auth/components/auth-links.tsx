import type * as React from "react";
import { Pressable, View } from "react-native";
import { Link } from "expo-router";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type AuthHref = React.ComponentProps<typeof Link>["href"];

function BackChevron(): React.JSX.Element {
  return (
    <View accessible={false} className="size-4 items-center justify-center">
      <View className="h-2 w-2 rotate-45 border-b-2 border-l-2 border-muted-foreground" />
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
        className="flex-row items-center gap-2 self-start rounded-md py-1 active:opacity-70"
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
      <Pressable accessibilityRole="button" className={cn("py-1 active:opacity-70", className)}>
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
