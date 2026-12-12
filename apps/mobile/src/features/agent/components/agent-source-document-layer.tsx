import * as React from "react";
import type { MobileDocumentPresentation, SourceServedAs } from "../document-viewer";
import type { SourceDocumentAnnotations } from "../use-source-document";
import type { ViewerCopy } from "../viewer-copy";
import { AgentSourceDocumentAnnotationEditor } from "./agent-source-document-annotation-editor";
import { AgentSourceDocumentAnnotations } from "./agent-source-document-annotations";
import { AgentSourceDocumentDownloads } from "./agent-source-document-download";

/**
 * The layer under the served document: the in-text annotation editor (only
 * where paragraphs are on screen), the downloads named after what they
 * serve, and the annotation list for the surfaces that carry one. Pure
 * presentation over the workflow callbacks it is handed.
 */
export function AgentSourceDocumentLayer({
  presentation,
  annotations,
  copy,
  busy,
  fileName,
  textSurfaceActive,
  canOpenInText,
  onOpenInText,
  onSelectAnnotation,
  onEditAnnotation,
  onDownload,
}: {
  presentation: MobileDocumentPresentation;
  annotations: SourceDocumentAnnotations;
  copy: ViewerCopy;
  busy: boolean;
  fileName: string | null;
  textSurfaceActive: boolean;
  canOpenInText: boolean;
  onOpenInText: () => void;
  onSelectAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string) => void;
  onDownload: (variant?: SourceServedAs) => void;
}): React.JSX.Element {
  return (
    <>
      {textSurfaceActive ? (
        <AgentSourceDocumentAnnotationEditor annotations={annotations} copy={copy} />
      ) : null}
      <AgentSourceDocumentDownloads
        presentation={presentation}
        fileName={fileName}
        copy={copy}
        busy={busy}
        onDownload={onDownload}
      />
      {presentation.mode === "text" || presentation.mode === "pdf" ? (
        <AgentSourceDocumentAnnotations
          annotations={annotations}
          copy={copy}
          textSurfaceActive={textSurfaceActive}
          canOpenInText={canOpenInText}
          onOpenInText={onOpenInText}
          onSelectAnnotation={onSelectAnnotation}
          onEditAnnotation={onEditAnnotation}
        />
      ) : null}
    </>
  );
}
