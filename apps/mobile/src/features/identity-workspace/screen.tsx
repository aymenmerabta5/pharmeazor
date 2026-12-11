import type * as React from "react";
import { ScrollView, View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useWorkspaceSelection } from "./use-workspace-selection";
import { WorkspaceBodySkeleton } from "./components/workspace-skeleton";
import { WorkspaceOrganizations } from "./workspace-organizations";
import { WorkspaceMembers } from "./workspace-members";
import { WorkspaceTeams } from "./workspace-teams";
import { WorkspaceInvitations } from "./workspace-invitations";
import { useTranslations } from "@/lib/i18n";
export function WorkspaceScreen(): React.JSX.Element {
  const t = useTranslations("workspace");
  const selection = useWorkspaceSelection();
  const { organizationId, teamId, permissions } = selection.queries;
  return (
    <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic">
      <View className="w-full max-w-[960px] self-center gap-6 p-5">
        <View className="gap-1">
          <Text className="text-sm font-medium text-primary">{t("kicker")}</Text>
          <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
            {t("title")}
          </Text>
          <Text className="text-sm leading-6 text-muted-foreground">{t("mobileDescription")}</Text>
        </View>
        {permissions.isPending ? (
          <Text accessibilityRole="progressbar" className="text-sm text-muted-foreground">
            {t("checkingPermissions")}
          </Text>
        ) : null}
        {permissions.hasError ? (
          <Alert variant="destructive" accessibilityRole="alert">
            <AlertDescription>{t("permissionsUnavailableDescription")}</AlertDescription>
            <Button variant="outline" size="sm" onPress={() => void permissions.retry()}>
              <Text>{t("retry")}</Text>
            </Button>
          </Alert>
        ) : null}
        {permissions.isPending ? (
          <WorkspaceBodySkeleton />
        ) : (
          <>
            <WorkspaceOrganizations selection={selection} />
            {organizationId ? (
              <>
                <WorkspaceMembers key={"members:" + organizationId} selection={selection} />
                <WorkspaceTeams
                  key={"teams:" + organizationId + ":" + teamId}
                  selection={selection}
                />
                <WorkspaceInvitations key={"invitations:" + organizationId} selection={selection} />
              </>
            ) : null}
          </>
        )}
      </View>
    </ScrollView>
  );
}
