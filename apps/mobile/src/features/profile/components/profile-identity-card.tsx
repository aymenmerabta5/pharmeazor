import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

/** Who is signed in: monogram, name, email, role and the profile action. */
export function ProfileIdentityCard({
  name,
  email,
  initials,
  roleLabel,
  editProfileLabel,
}: {
  name: string | null;
  email: string | null;
  initials: string;
  roleLabel: string;
  editProfileLabel: string;
}): React.JSX.Element {
  return (
    <View className="overflow-hidden rounded-3xl border border-primary/25 bg-card p-5">
      <View
        pointerEvents="none"
        className="absolute -end-14 -top-20 size-52 rounded-full bg-primary/10"
      />
      <View className="flex-row items-center gap-4">
        <View className="size-16 shrink-0 items-center justify-center rounded-full bg-primary/10">
          <Text className="text-xl font-semibold text-primary">{initials}</Text>
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-2xl font-semibold tracking-tight">{name}</Text>
          {email ? <Text className="text-sm leading-6 text-muted-foreground">{email}</Text> : null}
          <View className="mt-1 flex-row flex-wrap items-center gap-2">
            <Badge variant="secondary">
              <Text>{roleLabel}</Text>
            </Badge>
          </View>
        </View>
      </View>
      <Link href="/settings" asChild>
        <Button variant="outline" size="sm" className="mt-4 self-start">
          <Text>{editProfileLabel}</Text>
        </Button>
      </Link>
    </View>
  );
}
