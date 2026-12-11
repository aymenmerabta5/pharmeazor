import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { ManualSummary, ManualPaymentCopy } from "../types";
import { money } from "./format";
import { ManualSummaryPending } from "./manual-payment-pending";

/** The balance and transfer instructions for the manual top-up rail. */
export function ManualSummaryCard({
  copy,
  locale,
  summary,
  summaryPending,
  readError,
  showBalance,
  opening,
  openError,
  onOpen,
}: {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly summary?: ManualSummary;
  readonly summaryPending: boolean;
  readonly readError: boolean;
  readonly showBalance: boolean;
  readonly opening: boolean;
  readonly openError: boolean;
  readonly onOpen: () => Promise<void>;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {readError ? (
          <Alert variant="destructive" accessibilityRole="alert">
            <AlertDescription>{copy.readFailed}</AlertDescription>
          </Alert>
        ) : null}
        {summaryPending ? <ManualSummaryPending showBalance={showBalance} /> : null}
        {summary ? (
          <>
            {showBalance ? (
              <View className="gap-1 rounded-xl border border-border/70 bg-muted/30 px-4 py-3">
                <Text className="text-sm text-muted-foreground">{copy.balance}</Text>
                <Text className="text-3xl font-semibold tabular-nums">
                  {money(summary.balanceMinor, locale)}
                </Text>
                <Text className="text-sm leading-6 text-muted-foreground">{copy.balanceHelp}</Text>
              </View>
            ) : null}
            {summary.enabled ? (
              <>
                <Text className="rounded-lg bg-muted p-4 text-sm leading-6">
                  {summary.receiverInstructions}
                </Text>
                <Text className="text-sm leading-6 text-muted-foreground">{copy.webHelp}</Text>
                <Button disabled={opening} className="w-full" onPress={() => void onOpen()}>
                  <Text>{copy.openWeb}</Text>
                </Button>
              </>
            ) : (
              <Alert>
                <AlertDescription>{copy.unavailable}</AlertDescription>
              </Alert>
            )}
          </>
        ) : null}
        {openError ? (
          <Alert variant="destructive" accessibilityRole="alert">
            <AlertDescription>{copy.webUnavailable}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}
