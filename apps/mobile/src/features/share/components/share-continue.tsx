import * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { ShareAccessState, ShareCopy } from "../model";
import type { ShareConversationWorkflow } from "../use-share-conversation";
import { ShareComposer } from "./share-composer";

/**
 * The continuation card under the transcript.
 *
 * Signed-out visitors are sent to sign in, unverified accounts to email
 * verification, and accounts without a live plan to billing; only an admitted
 * visitor sees the composer that forks the conversation. The branching is the
 * pure `shareAccessState` decision, computed by the screen.
 */
export function ShareContinue({
  access,
  workflow,
  copy,
  onSignIn,
  onVerify,
  onChoosePlan,
}: {
  access: ShareAccessState;
  workflow: ShareConversationWorkflow;
  copy: ShareCopy;
  onSignIn: () => void;
  onVerify: () => void;
  onChoosePlan: () => void;
}): React.JSX.Element {
  const t = useTranslations("agent");
  return (
    <View className="mt-12 rounded-2xl border border-border bg-card p-5">
      <Text accessibilityRole="header" className="text-base font-semibold text-foreground">
        {copy.continueTitle}
      </Text>
      <Text className="mt-1 text-sm leading-6 text-muted-foreground">
        {copy.continueDescription}
      </Text>
      {access === "composer" ? (
        <View className="mt-4 gap-2">
          <ShareComposer
            workflow={workflow}
            copy={copy}
            label={t("messageLabel")}
            sendLabel={t("send")}
          />
          {workflow.error ? (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {workflow.error}
            </Text>
          ) : null}
        </View>
      ) : (
        <View className="mt-4">
          <Button
            onPress={access === "signIn" ? onSignIn : access === "verify" ? onVerify : onChoosePlan}
          >
            <Text>
              {access === "signIn" ? copy.signIn : access === "verify" ? copy.verify : copy.plan}
            </Text>
          </Button>
        </View>
      )}
    </View>
  );
}
