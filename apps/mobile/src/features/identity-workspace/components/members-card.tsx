import type * as React from "react";
import { View } from "react-native";
import { SelectField } from "@/components/form-fields/select-field";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { compactIdentityId } from "../access";
import { organizationRole } from "../types";
import type { WorkspaceMembers } from "../use-workspace-members";
import { useTranslations } from "@/lib/i18n";

export function MembersCard({
  model,
  loading,
}: {
  model: WorkspaceMembers;
  loading: boolean;
}): React.JSX.Element {
  const t = useTranslations("workspace");
  const roleLabel = (role: string) =>
    role === "owner" ? t("roles.owner") : role === "admin" ? t("roles.admin") : t("roles.member");
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1">
            <CardTitle>{t("members")}</CardTitle>
            <CardDescription>{t("membersPolicyDescription")}</CardDescription>
          </View>
          <Badge variant="secondary">
            <Text>{model.members.length}</Text>
          </Badge>
        </View>
      </CardHeader>
      <CardContent className="gap-3">
        {loading ? (
          <View className="gap-3">
            {[0, 1].map((index) => (
              <View key={index} className="gap-2 rounded-xl border border-border p-3">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-20" />
              </View>
            ))}
          </View>
        ) : null}
        {model.members.map((member) => (
          <View key={member.id} className="gap-2 rounded-xl border border-border p-3">
            <Text>
              {member.userId === model.currentUser?.id
                ? model.currentUser?.name || compactIdentityId(member.userId)
                : compactIdentityId(member.userId)}
            </Text>
            <Text className="text-sm text-muted-foreground">{roleLabel(member.role)}</Text>
            {model.access.canManageMember(member) ? (
              <View className="flex-row flex-wrap items-end gap-2">
                <View className="min-w-40 flex-1">
                  <SelectField
                    accessibilityLabel={t("memberRole")}
                    options={model.access.rolesForMember(member).map((role) => ({
                      value: role,
                      label: roleLabel(role),
                    }))}
                    value={member.role}
                    onChange={(role) => {
                      if (role !== member.role) model.changeRole(member, organizationRole(role));
                    }}
                    disabled={model.pending}
                  />
                </View>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={model.pending}
                  onPress={() => model.remove(member)}
                >
                  <Text>{t("remove")}</Text>
                </Button>
              </View>
            ) : null}
          </View>
        ))}
      </CardContent>
    </Card>
  );
}
