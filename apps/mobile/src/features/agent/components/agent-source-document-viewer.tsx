import * as React from "react";
import { Pressable } from "react-native";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import type { SourceServedAs } from "../document-viewer";
import type {
  DocumentVersionsState,
  SourceDocumentAnnotations,
  SourceDocumentNotice,
  SourceDocumentOpenRequest,
  SourceDocumentReadState,
} from "../use-source-document";
import { viewerCopy } from "../viewer-copy";
import { AgentSourceDocumentBody } from "./agent-source-document-body";
import { AgentSourceDocumentHeader } from "./agent-source-document-header";
import { AgentVersionsPanel } from "./agent-versions-panel";

/**
 * The one document viewer every mobile source row deep-links into.
 *
 * The header carries the evidence metadata and the served file's identity; the
 * body owns the read states, the document and its downloads. A PDF renders
 * inline on the surface the platform supports (see `agent-source-document-pdf`)
 * with the authenticated download beside it. The archived versions sit below
 * the document. The dialog is a pure view: the workflow is in
 * `use-source-document`.
 */
export function AgentSourceDocumentViewer({
  request,
  documentState,
  versions,
  downloadingChunkId,
  notice,
  pdfUri,
  pdfState,
  extractedText,
  extractedState,
  annotations,
  preferExtractedText,
  extractedOverrideText,
  extractedOverrideState,
  onClose,
  onRetryDocument,
  onDownload,
  onShowExtractedText,
}: {
  request: SourceDocumentOpenRequest | null;
  documentState: SourceDocumentReadState | null;
  versions: DocumentVersionsState;
  downloadingChunkId: string | null;
  notice: SourceDocumentNotice | null;
  pdfUri: string | null;
  pdfState: "idle" | "loading" | "ready" | "error";
  extractedText: string | null;
  extractedState: "idle" | "loading" | "ready" | "error";
  annotations: SourceDocumentAnnotations;
  preferExtractedText: boolean;
  extractedOverrideText: string | null;
  extractedOverrideState: "idle" | "loading" | "ready" | "error";
  onClose: () => void;
  onRetryDocument: () => void;
  onDownload: (chunkId: string, variant?: SourceServedAs) => void;
  onShowExtractedText: () => void;
}): React.JSX.Element {
  const { locale } = usePlatformI18n();
  const t = useTranslations("agent");
  const common = useTranslations("common");
  const copy = viewerCopy(locale);
  const document = documentState?.status === "ready" ? documentState.document : null;

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        accessibilityLabel={request?.sourceName || copy.document}
        className="max-h-[85%]"
      >
        <AgentSourceDocumentHeader request={request} document={document} copy={copy} t={t} />
        <AgentSourceDocumentBody
          request={request}
          documentState={documentState}
          downloadingChunkId={downloadingChunkId}
          notice={notice}
          pdfUri={pdfUri}
          pdfState={pdfState}
          extractedText={extractedText}
          extractedState={extractedState}
          annotations={annotations}
          preferExtractedText={preferExtractedText}
          extractedOverrideText={extractedOverrideText}
          extractedOverrideState={extractedOverrideState}
          onShowExtractedText={onShowExtractedText}
          onRetryDocument={onRetryDocument}
          onDownload={onDownload}
        />
        <AgentVersionsPanel versions={versions} />
        <DialogFooter className="mt-3">
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            className="min-h-11 items-center justify-center rounded-md border border-border px-4 active:opacity-70"
          >
            <Text className="text-sm font-medium text-foreground">{common("close")}</Text>
          </Pressable>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
