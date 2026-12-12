import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseMobileAnnotation, type MobileAnnotation } from "./document-viewer";

/**
 * The device-side annotations of one account: mobile-native notes anchored by
 * quote text in source documents.
 *
 * Mirrors `conversation-store`: the scope is the account id the agent screen
 * passes for the conversation window (`ownerId ?? "anonymous"`), so one
 * account never restores another's annotations, and the in-memory entry
 * survives the viewer closing while AsyncStorage survives a relaunch. This
 * store is the local truth for mobile items; syncing them into the server
 * envelope is the workflow hook's job, and a sync failure never loses what
 * was written here.
 */

const STORAGE_PREFIX = "pharmeazor:agent-annotations:v1:";
const CHUNK_SEPARATOR = ":chunk:";
/** The most annotations kept per document on device; older ones drop off. */
const MAX_STORED_ANNOTATIONS = 200;

interface ScopeEntry {
  annotations: readonly MobileAnnotation[];
  /** The storage key this entry reads/writes. */
  storageKey: string;
  /** AsyncStorage was read for this scope, so writes may start. */
  ready: boolean;
  /** Annotations changed before the read finished, so the read must not win. */
  dirty: boolean;
}

const scopes = new Map<string, ScopeEntry>();
const reads = new Map<string, Promise<readonly MobileAnnotation[]>>();

/** The storage key for one document's mobile annotations under one account. */
export function agentAnnotationStorageKey(scope: string, chunkId: string): string {
  return STORAGE_PREFIX + encodeURIComponent(scope) + CHUNK_SEPARATOR + encodeURIComponent(chunkId);
}

function entryFor(storageKey: string): ScopeEntry {
  const existing = scopes.get(storageKey);
  if (existing) return existing;
  const created: ScopeEntry = { annotations: [], storageKey, ready: false, dirty: false };
  scopes.set(storageKey, created);
  return created;
}

/** The in-memory annotations for one document, or none before hydration. */
export function mobileAnnotationsSnapshot(
  scope: string,
  chunkId: string,
): readonly MobileAnnotation[] {
  return scopes.get(agentAnnotationStorageKey(scope, chunkId))?.annotations ?? [];
}

/** Parse one stored blob; null when it is not a mobile-annotation list. */
export function parseStoredMobileAnnotations(raw: string): MobileAnnotation[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(value)) return null;
  const parsed = value.flatMap((entry) => {
    const annotation = parseMobileAnnotation(entry);
    return annotation ? [annotation] : [];
  });
  return parsed.slice(-MAX_STORED_ANNOTATIONS);
}

/**
 * Record annotations for one document.
 *
 * Writes immediately (no debounce): an annotation is a deliberate, small
 * action, and the local echo must survive even a kill right after saving.
 * Before hydration finishes the write only marks the scope dirty, so the
 * stored copy can never roll back a fresh edit.
 */
export function saveMobileAnnotations(
  scope: string,
  chunkId: string,
  annotations: readonly MobileAnnotation[],
): void {
  const storageKey = agentAnnotationStorageKey(scope, chunkId);
  const entry = entryFor(storageKey);
  const bounded = annotations.slice(-MAX_STORED_ANNOTATIONS);
  if (entry.annotations === bounded) return;
  entry.annotations = bounded;
  if (!entry.ready) {
    entry.dirty = true;
    return;
  }
  void AsyncStorage.setItem(storageKey, JSON.stringify(bounded)).catch(() => undefined);
}

/**
 * Read the persisted annotations of one document once per scope.
 *
 * A change made during the read wins over the stored copy, exactly like the
 * conversation window: the resolved list is what the caller should render.
 */
export function hydrateMobileAnnotations(
  scope: string,
  chunkId: string,
): Promise<readonly MobileAnnotation[]> {
  const storageKey = agentAnnotationStorageKey(scope, chunkId);
  const entry = entryFor(storageKey);
  if (entry.ready) return Promise.resolve(entry.annotations);
  const pending = reads.get(storageKey);
  if (pending) return pending;
  const read = AsyncStorage.getItem(storageKey)
    .catch(() => null)
    .then((raw) => {
      reads.delete(storageKey);
      const changedDuringRead = entry.dirty;
      if (!changedDuringRead && raw) {
        const restored = parseStoredMobileAnnotations(raw);
        if (restored) {
          entry.annotations = restored.filter((annotation) => annotation.chunkId === chunkId);
        }
      }
      entry.ready = true;
      entry.dirty = false;
      // Persist whatever won the race so the device copy matches memory.
      void AsyncStorage.setItem(storageKey, JSON.stringify(entry.annotations)).catch(
        () => undefined,
      );
      return entry.annotations;
    });
  reads.set(storageKey, read);
  return read;
}
