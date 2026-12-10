import * as React from "react";
import { SourceDocumentContext } from "./components/source-document-context";
import { useSourceDocument } from "./use-source-document";

/**
 * Composes the document-download workflow once for every source view.
 *
 * Views never call the workflow hook themselves: this container owns the
 * runtime and shares its typed state through context, so a view stays
 * prop-driven while every source row sees the same transfer.
 */
export function SourceDocumentProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const actions = useSourceDocument();
  return (
    <SourceDocumentContext.Provider value={actions}>{children}</SourceDocumentContext.Provider>
  );
}
