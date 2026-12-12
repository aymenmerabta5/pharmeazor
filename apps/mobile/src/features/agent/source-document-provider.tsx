import * as React from "react";
import { SourceDocumentContext } from "./components/source-document-context";
import { AgentSourceDocumentViewer } from "./components/agent-source-document-viewer";
import { useSourceDocument } from "./use-source-document";

/**
 * Composes the source-document workflow once for every source view.
 *
 * Views never call the workflow hook themselves: this container owns the
 * runtime, shares its actions through context, and renders the one viewer
 * dialog the whole conversation deep-links into. A view stays prop-driven while
 * every source row sees the same open document.
 */
export function SourceDocumentProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const workflow = useSourceDocument();
  const actions = React.useMemo(
    () => ({
      downloadingChunkId: workflow.downloadingChunkId,
      notice: workflow.notice,
      download: workflow.download,
      open: workflow.open,
    }),
    [workflow.downloadingChunkId, workflow.notice, workflow.download, workflow.open],
  );
  return (
    <SourceDocumentContext.Provider value={actions}>
      {children}
      <AgentSourceDocumentViewer
        request={workflow.openRequest}
        documentState={workflow.documentState}
        versions={workflow.versions}
        downloadingChunkId={workflow.downloadingChunkId}
        notice={workflow.notice}
        pdfUri={workflow.pdfUri}
        pdfState={workflow.pdfState}
        extractedText={workflow.extractedText}
        extractedState={workflow.extractedState}
        annotations={workflow.annotations}
        preferExtractedText={workflow.preferExtractedText}
        extractedOverrideText={workflow.extractedOverrideText}
        extractedOverrideState={workflow.extractedOverrideState}
        onClose={workflow.close}
        onRetryDocument={workflow.retryDocument}
        onDownload={workflow.download}
        onShowExtractedText={workflow.showExtractedText}
      />
    </SourceDocumentContext.Provider>
  );
}
