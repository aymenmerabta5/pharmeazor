import * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { ArrowLeft, Leaf } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/hooks/use-auth";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { resolveAgentEntitlement } from "@/features/agent/model";
import { subscriptionView } from "@/features/billing/model";
import { useBillingSnapshotQuery } from "@/features/billing/queries";
import { findLiveSubscription } from "@/lib/billing-liveness";
import {
  isWellFormedShareToken,
  principalEmailVerified,
  shareAccessState,
  shareCopy,
} from "./model";
import { SharedConversationRequestError, useSharedConversationQuery } from "./queries";
import { useShareConversation } from "./use-share-conversation";
import { ShareContinue } from "./components/share-continue";
import { SharedTranscript } from "./components/shared-transcript";

/**
 * The public share viewer: a read-only snapshot and its continuation card.
 *
 * The visitor's identity only chooses between the sign-in prompt, the email
 * verification prompt, the plan chooser and the fork composer — the same
 * states the web page derives. The fork route repeats every check
 * server-side; this screen never grants access by itself. A token that is
 * malformed, unknown or revoked renders the missing state, never a broken
 * transcript.
 */
export function SharedConversationScreen({ token }: { token: string }): React.JSX.Element {
  const router = useRouter();
  const { locale } = usePlatformI18n();
  const copy = shareCopy(locale);
  const common = useTranslations("common");
  const errors = useTranslations("errors");
  const brand = useTranslations("header")("productName");
  const leafColor = useResolveClassNames("text-primary-foreground").color;
  const backColor = useResolveClassNames("text-muted-foreground").color;

  const auth = useAuth();
  const signedIn = auth.isAuthenticated;
  const verificationRequired = signedIn && principalEmailVerified(auth.user) === false;
  const isAdmin = auth.user?.role === "admin" || auth.user?.role === "superAdmin";
  const snapshot = useBillingSnapshotQuery(signedIn && !isAdmin && !verificationRequired);
  const subscriptions =
    snapshot.data?.subscriptions.flatMap((value) => subscriptionView(value) ?? []) ?? [];
  const live = findLiveSubscription(subscriptions);
  const canContinue = resolveAgentEntitlement({
    isAdmin,
    livePlanId: live?.planId ?? null,
  }).subscribed;

  const query = useSharedConversationQuery(token);
  const workflow = useShareConversation({ token, signedIn, canContinue, copy });
  const wellFormed = isWellFormedShareToken(token);
  const missing =
    !wellFormed ||
    (query.isError &&
      (query.error instanceof SharedConversationRequestError ? query.error.status === 404 : false));
  const conversation = query.data ?? null;
  const sharedAt = React.useMemo(() => {
    if (!conversation) return null;
    const date = new Date(conversation.createdAt);
    return Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date)
      : null;
  }, [conversation, locale]);

  const goBack = React.useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [router]);
  const goSignIn = React.useCallback(() => {
    router.push({ pathname: "/auth/sign-in", params: { redirect: `/share/${token}` } });
  }, [router, token]);
  const goVerify = React.useCallback(() => router.push("/auth/verify-email"), [router]);
  const goPlan = React.useCallback(() => router.push("/billing"), [router]);

  return (
    <View className="flex-1 bg-background">
      <View className="flex-row items-center justify-between border-b border-border/80 px-5 py-3">
        <View className="flex-row items-center gap-2">
          <View className="size-8 items-center justify-center rounded-lg bg-primary">
            <Leaf size={16} strokeWidth={1.85} color={leafColor} accessibilityElementsHidden />
          </View>
          <Text className="font-semibold text-foreground">{brand}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.back}
          onPress={goBack}
          className="min-h-11 flex-row items-center gap-1.5 rounded-md px-2 active:opacity-70"
        >
          <ArrowLeft size={16} color={backColor} accessibilityElementsHidden />
          <Text className="text-sm text-muted-foreground">{copy.back}</Text>
        </Pressable>
      </View>

      {!wellFormed || missing ? (
        <View className="flex-1 items-center justify-center px-5 py-10">
          <View className="w-full max-w-[440px] gap-6">
            <View className="gap-2">
              <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight">
                {errors("notFoundTitle")}
              </Text>
              <Text className="text-sm leading-6 text-muted-foreground">{copy.missing}</Text>
            </View>
            <View className="flex-row flex-wrap gap-3">
              <Button onPress={goBack}>
                <Text>{errors("backHome")}</Text>
              </Button>
            </View>
          </View>
        </View>
      ) : query.isPending || auth.isPending ? (
        <View accessibilityRole="progressbar" className="flex-1 gap-4 px-5 py-8">
          <View className="h-3 w-28 rounded bg-muted" />
          <View className="h-8 w-2/3 rounded bg-muted" />
          <View className="h-20 rounded-xl bg-muted" />
          <View className="h-28 w-5/6 rounded-xl bg-muted" />
          <View className="h-24 rounded-xl bg-muted" />
        </View>
      ) : query.isError || !conversation ? (
        <View className="flex-1 items-center justify-center px-5 py-10">
          <View className="w-full max-w-[440px] gap-4">
            <Text accessibilityRole="alert" className="text-sm leading-6 text-destructive">
              {copy.missing}
            </Text>
            <Button onPress={() => void query.refetch()} className="self-start">
              <Text>{common("retry")}</Text>
            </Button>
          </View>
        </View>
      ) : (
        <ScrollView className="flex-1" contentContainerClassName="px-5 py-8 pb-10">
          <View className="mb-8 gap-2">
            <Text className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {copy.sharedConversation}
            </Text>
            <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
              {conversation.title}
            </Text>
            <View className="mt-1 flex-row flex-wrap items-center gap-2">
              <Text className="rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-medium text-foreground">
                {copy.readOnly}
              </Text>
              {sharedAt ? <Text className="text-xs text-muted-foreground">{sharedAt}</Text> : null}
            </View>
          </View>
          <SharedTranscript conversation={conversation} />
          <ShareContinue
            access={shareAccessState({ signedIn, verificationRequired, canContinue })}
            workflow={workflow}
            copy={copy}
            onSignIn={goSignIn}
            onVerify={goVerify}
            onChoosePlan={goPlan}
          />
          <Text className="mt-8 text-center text-[11px] leading-4 text-muted-foreground">
            {copy.disclaimer}
          </Text>
        </ScrollView>
      )}
    </View>
  );
}
