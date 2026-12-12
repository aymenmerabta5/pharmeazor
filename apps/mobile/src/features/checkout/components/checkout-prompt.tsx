import type * as React from "react";
import { Link } from "expo-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

/**
 * One prompt card with its single action: sign in, verify the email, or go
 * back to the plans. The screen resolves the copy; this only lays it out.
 */
export function CheckoutPrompt({
  title,
  description,
  href,
  label,
  outline = false,
}: {
  title: string;
  description: string;
  href: "/auth/sign-in" | "/auth/verify-email" | "/pricing";
  label: string;
  outline?: boolean;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Link href={href} asChild>
          <Button variant={outline ? "outline" : undefined}>
            <Text>{label}</Text>
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
