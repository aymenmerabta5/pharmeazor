import type { Viewer } from "@embedpdf/viewer-react";
import { revealPassageInSearch } from "../passage-reveal";

/** The annotation capability the viewer exposes, when its plugin is present. */
export interface AnnotationCapability {
  import?(bundle: unknown): Promise<unknown>;
}

/**
 * Read the annotation capability off the vendor viewer without assuming it exists.
 *
 * `Viewer.get` is untyped at this boundary, so the accessor names the shape the
 * caller actually uses instead of leaking `unknown` into the component.
 */
export function annotationOf(viewer: Viewer): AnnotationCapability | undefined {
  return (viewer as unknown as { get?: (name: string) => unknown }).get?.("annotation") as
    | AnnotationCapability
    | undefined;
}

/**
 * Bind the real search capability to the injectable reveal sequence.
 *
 * The sequence itself lives in `passage-reveal.ts` so its order, deduplication
 * and stop condition are unit-tested with a fake. This adapter only does the
 * vendor binding; a missing search plugin reports "not revealed" rather than
 * pretending the passage was found.
 */
export async function revealPassage(viewer: Viewer, passage: string): Promise<boolean> {
  const search = viewer.tryGet("search");
  if (!search) return false;
  const result = await revealPassageInSearch(
    {
      search: (query) => search.search(query),
      goToHit: (index) => search.goToHit(index),
    },
    passage,
  );
  return result.revealed;
}
