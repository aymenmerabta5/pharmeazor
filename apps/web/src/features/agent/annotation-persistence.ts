/**
 * The annotation layer of the source-document viewer.
 *
 * The EmbedPDF viewer keeps notes, highlights, text markup and freehand ink in
 * memory. Its bundle carries binary resources as `Uint8Array`, which JSON cannot
 * round-trip, so this module owns the wire envelope: the same bundle with each
 * resource base64-encoded, bounded and validated on both sides. Nothing here
 * talks to the network; `queries.ts` reads a layer and `mutations.ts` writes it.
 */

export interface SavedAnnotationBundle {
  readonly format: "embedpdf/annotations";
  readonly version: 1;
  readonly pages: readonly unknown[];
  readonly items: readonly unknown[];
  /** Binary resources, base64-encoded for JSON transport. */
  readonly resources: Readonly<Record<string, string>>;
}

/** The viewer's bundle shape, as much of it as this surface reads. */
export interface ViewerAnnotationBundle {
  readonly format?: unknown;
  readonly version?: unknown;
  readonly pages?: unknown;
  readonly items?: unknown;
  readonly resources?: unknown;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** True when a value is the annotation envelope this surface can restore. */
export function isSavedAnnotationBundle(value: unknown): value is SavedAnnotationBundle {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const bundle = value as Record<string, unknown>;
  if (bundle.format !== "embedpdf/annotations" || bundle.version !== 1) return false;
  if (!Array.isArray(bundle.pages) || !Array.isArray(bundle.items)) return false;
  if (typeof bundle.resources !== "object" || bundle.resources === null) return false;
  return Object.values(bundle.resources as Record<string, unknown>).every(
    (resource) => typeof resource === "string" && BASE64.test(resource),
  );
}

/**
 * Flatten the viewer's bundle (binary resources included) to JSON.
 *
 * Returns null for anything this surface cannot restore rather than saving a
 * lossy half-bundle: a saved layer that cannot be re-imported is worse than no
 * layer, because the reader would believe their notes were kept.
 */
export function encodeAnnotationBundle(
  bundle: ViewerAnnotationBundle,
): SavedAnnotationBundle | null {
  if (bundle.format !== "embedpdf/annotations" || bundle.version !== 1) return null;
  if (!Array.isArray(bundle.pages) || !Array.isArray(bundle.items)) return null;
  const resources: Record<string, string> = {};
  if (typeof bundle.resources === "object" && bundle.resources !== null) {
    for (const [key, value] of Object.entries(bundle.resources as Record<string, unknown>)) {
      if (value instanceof Uint8Array) resources[key] = bytesToBase64(value);
      else return null;
    }
  }
  return {
    format: "embedpdf/annotations",
    version: 1,
    pages: bundle.pages,
    items: bundle.items,
    resources,
  };
}

/** Rebuild the viewer bundle, resources as bytes again; null when it cannot be restored. */
export function decodeAnnotationBundle(saved: SavedAnnotationBundle): {
  format: string;
  version: number;
  pages: readonly unknown[];
  items: readonly unknown[];
  resources: Record<string, Uint8Array>;
} | null {
  try {
    return {
      format: saved.format,
      version: saved.version,
      pages: saved.pages,
      items: saved.items,
      resources: Object.fromEntries(
        Object.entries(saved.resources).map(([key, value]) => [key, base64ToBytes(value)]),
      ),
    };
  } catch {
    // atob throws on malformed base64: an unusable layer is ignored, never
    // imported half-way.
    return null;
  }
}
