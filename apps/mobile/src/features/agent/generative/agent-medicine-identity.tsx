import type * as React from "react";
import { View } from "react-native";
import type { AgentEvidenceRegistryProduct } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

type StatusKey =
  | "identityStatusRegistered"
  | "identityStatusWithdrawn"
  | "identityStatusNonRenewed"
  | "identityStatusUnknown";

function statusKey(status: string): StatusKey {
  if (status === "registered") return "identityStatusRegistered";
  if (status === "withdrawn") return "identityStatusWithdrawn";
  if (status === "non_renewed") return "identityStatusNonRenewed";
  return "identityStatusUnknown";
}

function statusVariant(status: string): "default" | "outline" | "destructive" {
  if (status === "withdrawn" || status === "non_renewed") return "destructive";
  if (status === "registered") return "default";
  return "outline";
}

function presentation(product: AgentEvidenceRegistryProduct): string {
  return [product.form, product.dosage, product.pack].filter(Boolean).join(" · ");
}

/**
 * The register rows behind an answer.
 *
 * A row is a fact, not a recommendation: the status, schedule and withdrawal
 * reason are shown exactly as the register returned them, and the boundary text
 * the lookup carries stays attached.
 */
export function AgentMedicineIdentity({
  props,
}: {
  props: {
    query: string;
    products: readonly AgentEvidenceRegistryProduct[];
    total: number;
    truncated: boolean;
    disclaimer: string;
  };
}): React.JSX.Element {
  const t = useTranslations("agent");

  return (
    <View className="rounded-2xl border border-border bg-card px-3 py-3">
      <Text className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {t("identityTitle")}
      </Text>
      {props.query ? (
        <Text className="mt-1 text-xs text-muted-foreground">
          {t("identityQuery", { query: props.query })}
        </Text>
      ) : null}
      <View className="mt-3 gap-3">
        {props.products.map((product) => (
          <View
            key={product.registrationNumber}
            className="border-t border-border/70 pt-3 first:border-t-0 first:pt-0"
          >
            <View className="flex-row flex-wrap items-start justify-between gap-2">
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-sm font-medium text-foreground">
                  {product.brand}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {product.dci ?? "—"} · {product.registrationNumber}
                </Text>
              </View>
              <Badge variant={statusVariant(product.registrationStatus)}>
                {t(statusKey(product.registrationStatus))}
              </Badge>
            </View>
            {product.schedule ? (
              <View className="mt-2 flex-row gap-3">
                <Text className="text-xs leading-5 text-muted-foreground">
                  {t("identitySchedule")}
                </Text>
                <Text className="flex-1 text-xs leading-5 text-foreground">{product.schedule}</Text>
              </View>
            ) : null}
            {product.holder ? (
              <View className="mt-1 flex-row gap-3">
                <Text className="text-xs leading-5 text-muted-foreground">
                  {t("identityHolder")}
                </Text>
                <Text className="flex-1 text-xs leading-5 text-foreground">{product.holder}</Text>
              </View>
            ) : null}
            {presentation(product) ? (
              <View className="mt-1 flex-row gap-3">
                <Text className="text-xs leading-5 text-muted-foreground">
                  {t("identityPresentation")}
                </Text>
                <Text className="flex-1 text-xs leading-5 text-foreground">
                  {presentation(product)}
                </Text>
              </View>
            ) : null}
            {product.withdrawalDate ? (
              <Text className="mt-1 text-xs leading-5 text-destructive">
                {t("identityWithdrawnOn", {
                  date: product.withdrawalDate,
                  reason: product.withdrawalReason ?? "—",
                })}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
      {props.truncated ? (
        <Text className="mt-2 text-xs text-muted-foreground">
          {t("identityCount", { total: props.total })}
        </Text>
      ) : null}
      <Text className="mt-2 text-xs leading-5 text-muted-foreground">{props.disclaimer}</Text>
    </View>
  );
}
