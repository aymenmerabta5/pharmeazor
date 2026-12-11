import type * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

/** The account card: identity summary and the sign-out action. */
export function ProfileAccountCard({
  title,
  emailLabel,
  email,
  roleLabel,
  signOutLabel,
  signOutPending,
  onSignOut,
}: {
  title: string;
  emailLabel: string;
  email: string | null;
  roleLabel: string;
  signOutLabel: string;
  signOutPending: boolean;
  onSignOut: () => void;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="gap-3">
        <View className="flex-row items-baseline justify-between gap-3">
          <Text className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {emailLabel}
          </Text>
          <Text className="min-w-0 flex-1 text-end text-sm" numberOfLines={1}>
            {email ?? ""}
          </Text>
        </View>
        <Badge variant="secondary">
          <Text>{roleLabel}</Text>
        </Badge>
      </CardContent>
      <CardFooter className="border-t border-border pt-4">
        <Button
          variant="outline"
          className="border-destructive/40 bg-card"
          isLoading={signOutPending}
          disabled={signOutPending}
          onPress={onSignOut}
        >
          <Text className="text-destructive">{signOutLabel}</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}
