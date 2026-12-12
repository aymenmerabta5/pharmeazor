"use client";
import type * as React from "react";
import { ReceiptText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BillingInvoice } from "@/lib/billing-catalog";
import { formatBillingInvoiceAmount } from "@/lib/billing-money";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { invoiceBadgeVariant, invoiceStatusKey } from "../model";

/**
 * The issued invoices for this account.
 *
 * Read-only by design: an invoice is the rail's record of a charge, so the
 * card lists the provider, the amount, and the rail's status and offers no
 * action. A settled invoice reads quiet; an open one reads loud.
 */
export function InvoicesCard({
  invoices,
}: {
  invoices: readonly BillingInvoice[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("billing");
  const locale = useSurfaceLocale();
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <ReceiptText className="size-4" aria-hidden />
          </span>
          <CardTitle as="h2">{t("invoices")}</CardTitle>
        </div>
        <CardDescription className="max-w-[65ch]">{t("invoiceDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        {invoices.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-5">
            <p className="text-sm font-medium">{t("noInvoices")}</p>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {t("noInvoicesDescription")}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {invoices.map((invoice) => (
              <li
                key={invoice.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <p className="min-w-0 truncate text-sm tabular-nums">
                  {invoice.provider} ·{" "}
                  {formatBillingInvoiceAmount(
                    {
                      provider: invoice.provider,
                      amount: invoice.amount,
                      currency: invoice.currency ?? undefined,
                    },
                    locale,
                  )}
                </p>
                <Badge variant={invoiceBadgeVariant(invoice)}>
                  {t(invoiceStatusKey(invoice.status))}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
