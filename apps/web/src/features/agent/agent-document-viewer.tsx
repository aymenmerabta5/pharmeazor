"use client";
import * as React from "react";
import type { AgentEvidenceDocument } from "./evidence";
import { AgentDocumentSheet } from "./components/agent-document-sheet";
import { useAgentDocumentViewer } from "./use-agent-document-viewer";

/**
 * What the source list can ask the viewer to do.
 *
 * The viewer stays outside the json-render Renderer: this provider wraps the
 * renderer and the prose fallback, and the SourceList block reaches it through
 * this context. The block catalog stays closed; opening a document is not a
 * new block type or a model-authored action.
 */
export interface AgentDocumentActions {
  /**
   * Open the document behind one passage at that passage.
   *
   * The chunk id identifies the document; the passage text is the anchor the
   * viewer locates and highlights. A caller that has no anchor passes null and
   * the viewer opens at the start.
   */
  openDocument(chunkId: string, passage: string | null): void;
}

const AgentDocumentViewerContext = React.createContext<AgentDocumentActions | null>(null);

/**
 * The viewer actions for the current answer, or null outside one.
 *
 * A source list rendered outside the provider (a shared transcript, a test)
 * keeps its links and has no viewer to open; null lets it omit the control
 * instead of rendering a dead button.
 */
export function useAgentDocumentActions(): AgentDocumentActions | null {
  return React.useContext(AgentDocumentViewerContext);
}

/**
 * Composition boundary for the document sheet.
 *
 * The workflow lives in `useAgentDocumentViewer`; this wrapper only exposes its
 * actions to the render tree and renders the sheet with typed props. It sits at
 * the feature root, outside `components/`, because it composes a feature
 * workflow instead of being a prop-driven view.
 */
export function AgentDocumentViewerProvider({
  documents,
  children,
}: {
  documents: readonly AgentEvidenceDocument[];
  children: React.ReactNode;
}): React.JSX.Element {
  const viewer = useAgentDocumentViewer(documents);
  const actions = React.useMemo<AgentDocumentActions>(
    () => ({ openDocument: viewer.openDocument }),
    [viewer.openDocument],
  );

  return (
    <AgentDocumentViewerContext.Provider value={actions}>
      {children}
      <AgentDocumentSheet
        open={viewer.open}
        chunkId={viewer.chunkId}
        passage={viewer.passage}
        document={viewer.document}
        state={viewer.state}
        loading={viewer.loading}
        onRetry={viewer.retry}
        onClose={viewer.closeDocument}
        savedAnnotations={viewer.savedAnnotations}
        onViewerReady={viewer.registerViewer}
        onSaveAnnotations={viewer.saveAnnotations}
        annotationSaveState={viewer.annotationSaveState}
        annotationSaveDisabled={viewer.annotationLoadState !== "ready"}
        versions={viewer.versions}
      />
    </AgentDocumentViewerContext.Provider>
  );
}
