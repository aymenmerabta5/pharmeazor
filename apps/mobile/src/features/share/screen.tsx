import * as React from "react";
import { ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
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
import { ShareConversationHeader } from "./components/share-conversation-header";
import { ShareHeader } from "./components/share-header";
import { ShareError, ShareLoading, ShareMissing } from "./components/share-states";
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
  const brand = useTranslations("header")("productName");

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
      <ShareHeader brand={brand} backLabel={copy.back} onBack={goBack} />

      {!wellFormed || missing ? (
        <ShareMissing message={copy.missing} onBack={goBack} />
      ) : query.isPending || auth.isPending ? (
        <ShareLoading />
      ) : query.isError || !conversation ? (
        <ShareError message={copy.missing} onRetry={() => void query.refetch()} />
      ) : (
        <ScrollView className="flex-1" contentContainerClassName="px-5 py-8 pb-10">
          <ShareConversationHeader copy={copy} title={conversation.title} sharedAt={sharedAt} />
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
