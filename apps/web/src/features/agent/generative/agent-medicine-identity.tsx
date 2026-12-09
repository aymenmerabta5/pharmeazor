"use client";
import type * as React from "react";
import { Pill } from "lucide-react";
import type { AgentEvidenceRegistryProduct } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { useSurfaceTranslations } from "@/lib/translations";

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
  const t = useSurfaceTranslations("agent");

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <Pill className="size-4" aria-hidden />
        {t("identityTitle")}
      </div>
      {props.query ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("identityQuery", { query: props.query })}
        </p>
      ) : null}
      <ul className="mt-3 space-y-3">
        {props.products.map((product) => (
          <li
            key={product.registrationNumber}
            className="border-t border-border/70 pt-3 first:border-t-0 first:pt-0"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{product.brand}</p>
                <p className="text-xs text-muted-foreground">
                  {product.dci ?? "—"} · {product.registrationNumber}
                </p>
              </div>
              <Badge variant={statusVariant(product.registrationStatus)}>
                {t(statusKey(product.registrationStatus))}
              </Badge>
            </div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs leading-5">
              {product.schedule ? (
                <>
                  <dt className="text-muted-foreground">{t("identitySchedule")}</dt>
                  <dd className="text-foreground">{product.schedule}</dd>
                </>
              ) : null}
              {product.holder ? (
                <>
                  <dt className="text-muted-foreground">{t("identityHolder")}</dt>
                  <dd className="text-foreground">{product.holder}</dd>
                </>
              ) : null}
              {presentation(product) ? (
                <>
                  <dt className="text-muted-foreground">{t("identityPresentation")}</dt>
                  <dd className="text-foreground">{presentation(product)}</dd>
                </>
              ) : null}
            </dl>
            {product.withdrawalDate ? (
              <p className="mt-1 text-xs leading-5 text-destructive">
                {t("identityWithdrawnOn", {
                  date: product.withdrawalDate,
                  reason: product.withdrawalReason ?? "—",
                })}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {props.truncated ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("identityCount", { total: props.total })}
        </p>
      ) : null}
      <p className="mt-2 text-xs leading-5 text-muted-foreground" dir="auto">
        {props.disclaimer}
      </p>
    </section>
  );
}
