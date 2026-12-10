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
  openDocument(chunkId: string): void;
}

const NO_VIEWER: AgentDocumentActions = { openDocument: () => undefined };

const AgentDocumentViewerContext = React.createContext<AgentDocumentActions | null>(null);

/**
 * The viewer actions for the current answer.
 *
 * A source list rendered outside the provider (a shared transcript, a test)
 * keeps its links and simply has no viewer to open; the no-op makes that
 * absence inert instead of crashing the answer.
 */
export function useAgentDocumentActions(): AgentDocumentActions {
  return React.useContext(AgentDocumentViewerContext) ?? NO_VIEWER;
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
      />
    </AgentDocumentViewerContext.Provider>
  );
}
