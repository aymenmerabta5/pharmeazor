import type * as React from "react";
import { Pressable, View } from "react-native";
import { Link } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { ProfileLink } from "../model";

/** The destinations list: one tappable row per account area. */
export function ProfileQuickLinksCard({
  title,
  links,
}: {
  title: string;
  links: readonly ProfileLink[];
}): React.JSX.Element {
  const chevronColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {links.map((link, index) => (
          <Link key={link.key} href={link.href} asChild>
            <Pressable
              accessibilityRole="link"
              className={
                index === 0
                  ? "min-h-16 flex-row items-center gap-3 py-3 active:opacity-70"
                  : "min-h-16 flex-row items-center gap-3 border-t border-border py-3 active:opacity-70"
              }
            >
              <View className="size-10 shrink-0 items-center justify-center rounded-lg bg-secondary">
                <Text className="text-[10px] font-bold tracking-wide text-primary">
                  {link.monogram}
                </Text>
              </View>
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-medium">{link.label}</Text>
                <Text className="text-xs leading-5 text-muted-foreground">{link.description}</Text>
              </View>
              <View className="rtl:rotate-180">
                <ChevronRight size={16} strokeWidth={2} color={chevronColor} />
              </View>
            </Pressable>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
