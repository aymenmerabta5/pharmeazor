import { Copy, ExternalLink, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentShareSummary } from "../model";

/** The link table: one row per active snapshot. */
export function AgentShareTable({
  shares,
  formatDate,
  deleting,
  deletingId,
  onCopy,
  onDelete,
}: {
  shares: readonly AgentShareSummary[];
  formatDate: Intl.DateTimeFormat;
  deleting: boolean;
  deletingId: string | null;
  onCopy(share: AgentShareSummary): void;
  onDelete(share: AgentShareSummary): void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("sharedLinkName")}</TableHead>
          <TableHead>{t("sharedLinkType")}</TableHead>
          <TableHead>{t("sharedLinkDate")}</TableHead>
          <TableHead className="w-24 text-end">{t("sharedLinkActions")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shares.map((entry) => (
          <TableRow key={entry.id}>
            <TableCell className="max-w-[18rem]">
              <a
                href={`/share/${encodeURIComponent(entry.token)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-w-0 items-center gap-1.5 font-medium underline-offset-4 hover:underline"
              >
                <span className="truncate">{entry.title}</span>
                <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              </a>
            </TableCell>
            <TableCell className="text-muted-foreground">{t("sharedLinkConversation")}</TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              {formatDate.format(new Date(entry.createdAt))}
            </TableCell>
            <TableCell>
              <div className="flex items-center justify-end gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("sharedLinkCopy")}
                  onClick={() => onCopy(entry)}
                >
                  <Copy className="size-4" aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("sharedLinkDelete")}
                  disabled={deleting}
                  onClick={() => onDelete(entry)}
                >
                  {deletingId === entry.id ? (
                    <Loader2
                      className="size-4 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : (
                    <Trash2 className="size-4" aria-hidden />
                  )}
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
