"use client";

import type * as React from "react";
import type { AdminOverviewAiModel, AdminOverviewAiUser } from "@repo/contracts";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { ChartCard } from "./chart-card";
import { aiUserLabel, compactNumber, exactNumber, modelLabel, usdAmount } from "../../model";

/** Token and cost breakdown behind the usage chart. */
export function AiBreakdown({
  models,
  topUsers,
}: {
  models: readonly AdminOverviewAiModel[];
  topUsers: readonly AdminOverviewAiUser[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  const empty = models.length === 0 && topUsers.length === 0;
  return (
    <ChartCard
      title={t("overview.ai.byModel")}
      description={t("overview.ai.description")}
      className="lg:col-span-5"
    >
      {empty ? (
        <p className="py-16 text-center text-sm text-muted-foreground">{t("overview.ai.empty")}</p>
      ) : (
        <div className="space-y-6">
          <div className="space-y-3">
            {models.map((model) => (
              <div
                key={model.provider + "\u0000" + model.model}
                className="min-w-0 rounded-md border bg-muted/40 px-3 py-2.5"
              >
                <p className="truncate text-sm font-medium">{modelLabel(model)}</p>
                <dl className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{t("overview.ai.calls")}</dt>
                    <dd className="font-medium tabular-nums">{exactNumber(model.calls, locale)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{t("overview.ai.tokens")}</dt>
                    <dd className="font-medium tabular-nums">
                      {compactNumber(model.inputTokens + model.outputTokens, locale)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{t("overview.ai.estimatedCost")}</dt>
                    <dd className="font-medium tabular-nums">
                      {usdAmount(model.estimatedCostUsd, locale)}
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>

          {topUsers.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold tracking-tight">{t("overview.ai.topUsers")}</h3>
              <ol className="divide-y">
                {topUsers.map((user) => (
                  <li
                    key={user.userId ?? "anonymous"}
                    className="flex min-w-0 items-center gap-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {aiUserLabel(user, t("overview.ai.anonymous"))}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {exactNumber(user.calls, locale)} {t("overview.ai.calls")}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">
                      {compactNumber(user.totalTokens, locale)}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      )}
    </ChartCard>
  );
}
