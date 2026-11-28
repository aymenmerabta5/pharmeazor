"use client";

import type * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentQuotaWorkflow } from "../use-agent-quota";

/** Presentational card for the account's assistant limits. */
export function QuotaView({ state }: { state: AgentQuotaWorkflow }): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle as="h2">{t("quota.title")}</CardTitle>
          {state.planLabel ? (
            <Badge variant="secondary">{t("quota.plan", { plan: state.planLabel })}</Badge>
          ) : state.unlimited ? null : (
            <Badge variant="outline">{t("quota.noPlan")}</Badge>
          )}
        </div>
        <CardDescription className="max-w-[60ch]">{t("quota.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {state.failed ? (
          <Alert variant="destructive">
            <AlertTitle>{t("quota.errorTitle")}</AlertTitle>
            <AlertDescription>{t("quota.error")}</AlertDescription>
          </Alert>
        ) : null}
        {!state.failed && state.unlimited ? (
          <p className="text-sm text-muted-foreground">{t("quota.unlimitedHint")}</p>
        ) : null}
        {!state.failed && !state.unlimited && !state.planLabel ? (
          <p className="text-sm text-muted-foreground">{t("quota.noPlanHint")}</p>
        ) : null}
        {state.windows.length > 0 ? (
          <ul className="flex flex-col gap-4">
            {state.windows.map((row) => (
              <li key={row.window} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{row.label}</span>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {row.limit === null
                      ? t("quota.usedUnlimited", { used: row.used })
                      : t("quota.usedOf", { used: row.used, limit: row.limit })}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={row.label}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={row.percent}
                  className="h-2 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={
                      row.exhausted
                        ? "h-full rounded-full bg-destructive"
                        : "h-full rounded-full bg-primary"
                    }
                    style={{ inlineSize: row.percent + "%" }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">{row.calls}</span>
                  {row.exhausted ? (
                    <span className="text-xs font-medium text-destructive">
                      {t("quota.exhausted")}
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
