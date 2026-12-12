import * as React from "react";
import { Pressable, View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NativeFormField } from "@/components/form-fields/native-field";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { useMaintenance } from "./use-maintenance";

/**
 * The maintenance notice, mirroring the web page's copy and states.
 *
 * The gate itself is server-side on web (the proxy rewrites requests while
 * maintenance mode is on and the bypass cookie is issued by
 * `/maintenance/access`); there is no equivalent per-request gate to extend
 * in the mobile root layout, so this screen is reachable by deep link and
 * ready for a future gate without inventing one here. The administrator
 * access form posts to the same endpoint the web form uses.
 */
export function MaintenanceScreen(): React.JSX.Element {
  const t = useTranslations("errors");
  const {
    administratorAccessOpen,
    setAdministratorAccessOpen,
    token,
    setToken,
    pending,
    failed,
    submitAccess,
  } = useMaintenance();

  return (
    <View className="flex-1 bg-background px-5 py-10">
      <View className="w-full max-w-lg gap-3 self-start">
        <Text className="text-sm font-medium text-muted-foreground">{t("maintenance.status")}</Text>
        <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight">
          {t("maintenance.title")}
        </Text>
        <Text className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
          {t("maintenance.description")}
        </Text>
        <View className="mt-5 w-full rounded-lg border border-border/70 bg-card">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: administratorAccessOpen }}
            onPress={() => setAdministratorAccessOpen((current) => !current)}
            className="min-h-11 justify-center rounded-lg px-5"
          >
            <Text className="text-sm font-medium">{t("maintenance.administratorAccess")}</Text>
          </Pressable>
          {administratorAccessOpen ? (
            <View className="gap-3 border-t border-border/70 p-5">
              {failed ? (
                <Alert accessibilityRole="alert" variant="destructive">
                  <AlertDescription>{t("genericDescription")}</AlertDescription>
                </Alert>
              ) : null}
              <NativeFormField
                label={t("maintenance.accessLabel")}
                value={token}
                onChange={setToken}
                onBlur={() => undefined}
                errors={[]}
                secureTextEntry
                autoCapitalize="none"
                disabled={pending}
                placeholder=""
              />
              <Button
                isLoading={pending}
                disabled={token.trim().length < 32 || pending}
                onPress={() => void submitAccess()}
              >
                <Text>{t("maintenance.accessAction")}</Text>
              </Button>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
