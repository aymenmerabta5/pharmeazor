import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatMessage, ChatMessageAttachment } from "./model";
import type { EveSessionCursor } from "./mutations";

/** The device-side part of a conversation: the Eve cursor and the transcript window. */
export interface AgentConversationSnapshot {
  readonly session: EveSessionCursor | null;
  readonly messages: readonly ChatMessage[];
}

/** A hydrated window and the scope it belongs to, so a late read cannot cross scopes. */
export interface RestoredAgentConversation {
  readonly scope: string;
  readonly snapshot: AgentConversationSnapshot;
}

const STORAGE_PREFIX = "pharmeazor:agent-conversation:v1:";
const CONVERSATION_SEPARATOR = ":conversation:";
/**
 * The transcript the device keeps.
 *
 * The Eve session is the durable conversation; the device only restores the
 * recent window so a relaunch does not open an empty tab. Capping the window
 * keeps the AsyncStorage blob small while covering a long working session.
 */
const MAX_STORED_MESSAGES = 80;
const WRITE_DELAY_MS = 400;

const EMPTY: AgentConversationSnapshot = { session: null, messages: [] };

interface ScopeEntry {
  snapshot: AgentConversationSnapshot;
  /** The storage key this entry writes to. */
  storageKey: string;
  /** AsyncStorage was read for this scope, so writes may start. */
  ready: boolean;
  /** The snapshot changed before the read finished, so the read must not win. */
  dirty: boolean;
}

const scopes = new Map<string, ScopeEntry>();
const reads = new Map<string, Promise<AgentConversationSnapshot>>();
const writes = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * The storage key for one conversation window.
 *
 * A null conversation id is the historic single-conversation key, so windows
 * stored before conversation history existed keep restoring. A conversation
 * id gets its own key after the encoded scope, which cannot collide with a
 * legacy key because `encodeURIComponent` escapes the separator.
 */
export function agentConversationStorageKey(scope: string, conversationId: string | null): string {
  const base = STORAGE_PREFIX + encodeURIComponent(scope);
  return conversationId ? base + CONVERSATION_SEPARATOR + encodeURIComponent(conversationId) : base;
}

function entryFor(storageKey: string): ScopeEntry {
  const existing = scopes.get(storageKey);
  if (existing) return existing;
  const created: ScopeEntry = { snapshot: EMPTY, storageKey, ready: false, dirty: false };
  scopes.set(storageKey, created);
  return created;
}

/**
 * The transcript held in memory for one auth scope.
 *
 * The tab route unmounts whenever the person switches tabs, so the conversation
 * cannot live only in its reducer. This store keeps it for the life of the
 * process and `hydrateAgentConversation` restores it from AsyncStorage after a
 * relaunch. Keys are account ids, so one account never restores another
 * account's conversation.
 */
export function agentConversationSnapshot(scope: string): AgentConversationSnapshot {
  return agentConversationSnapshotFor(scope, null);
}

/** The in-memory window for one conversation, or the legacy window when id is null. */
export function agentConversationSnapshotFor(
  scope: string,
  conversationId: string | null,
): AgentConversationSnapshot {
  return scopes.get(agentConversationStorageKey(scope, conversationId))?.snapshot ?? EMPTY;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSession(value: unknown): EveSessionCursor | null {
  if (!isRecord(value)) return null;
  const { sessionId, nextIndex } = value;
  return typeof sessionId === "string" &&
    typeof nextIndex === "number" &&
    Number.isFinite(nextIndex)
    ? { sessionId, nextIndex }
    : null;
}

function parseAttachments(value: unknown): ChatMessageAttachment[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const attachments = value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.name !== "string") return [];
    const size =
      typeof entry.size === "number" && Number.isFinite(entry.size) ? entry.size : undefined;
    return [
      {
        name: entry.name,
        mediaType: typeof entry.mediaType === "string" ? entry.mediaType : "",
        ...(size === undefined ? {} : { size }),
      } satisfies ChatMessageAttachment,
    ];
  });
  return attachments.length > 0 ? attachments : undefined;
}

function parseMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  const { id, role, text } = value;
  if (typeof id !== "number" || !Number.isFinite(id)) return null;
  if (role !== "user" && role !== "assistant") return null;
  if (typeof text !== "string") return null;
  const attachments = parseAttachments(value.attachments);
  if (role === "user") return { id, role, text, ...(attachments ? { attachments } : {}) };
  // Trace and evidence are rendered as typed structures. A stored blob that no
  // longer matches the shape is dropped instead of being cast into the view.
  const trace = Array.isArray(value.trace)
    ? value.trace.filter((step) => isRecord(step) && typeof step.type === "string")
    : [];
  return {
    id,
    role,
    text,
    trace: trace as ChatMessage["trace"],
    evidence: isRecord(value.evidence)
      ? (value.evidence as unknown as NonNullable<ChatMessage["evidence"]>)
      : null,
  };
}

/** Parse one stored window; null when the blob is not a snapshot at all. */
export function parseAgentConversationSnapshot(raw: string): AgentConversationSnapshot | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const messages = Array.isArray(value.messages)
    ? value.messages.flatMap((message) => {
        const parsed = parseMessage(message);
        return parsed ? [parsed] : [];
      })
    : [];
  return { session: parseSession(value.session), messages };
}

function scheduleWrite(storageKey: string): void {
  const entry = scopes.get(storageKey);
  if (!entry?.ready) return;
  const pending = writes.get(storageKey);
  if (pending) clearTimeout(pending);
  writes.set(
    storageKey,
    setTimeout(() => {
      writes.delete(storageKey);
      const current = scopes.get(storageKey);
      if (!current) return;
      const snapshot: AgentConversationSnapshot = {
        session: current.snapshot.session,
        messages: current.snapshot.messages.slice(-MAX_STORED_MESSAGES),
      };
      void AsyncStorage.setItem(storageKey, JSON.stringify(snapshot)).catch(() => undefined);
    }, WRITE_DELAY_MS),
  );
}

function saveToSlot(storageKey: string, snapshot: AgentConversationSnapshot): void {
  const entry = entryFor(storageKey);
  // The first render after a cold start saves the empty snapshot it read. That
  // is not a change, and treating it as one would overwrite the stored window
  // before hydration can restore it.
  if (entry.snapshot.session === snapshot.session && entry.snapshot.messages === snapshot.messages)
    return;
  entry.snapshot = snapshot;
  if (!entry.ready) {
    entry.dirty = true;
    return;
  }
  scheduleWrite(storageKey);
}

/** Record a snapshot; before hydration finishes it only marks the scope dirty. */
export function saveAgentConversation(scope: string, snapshot: AgentConversationSnapshot): void {
  saveToSlot(agentConversationStorageKey(scope, null), snapshot);
}

/**
 * Record a snapshot for one conversation.
 *
 * The conversation slot is the durable per-conversation window. The legacy
 * slot mirrors it, because the legacy window is what a relaunch reads before
 * anyone picks a conversation from history: the last active conversation is
 * the one that should reopen.
 */
export function saveAgentConversationFor(
  scope: string,
  conversationId: string | null,
  snapshot: AgentConversationSnapshot,
): void {
  saveToSlot(agentConversationStorageKey(scope, conversationId), snapshot);
  if (conversationId) saveToSlot(agentConversationStorageKey(scope, null), snapshot);
}

/**
 * Read the persisted window once per scope.
 *
 * A conversation that already changed in this process wins over the stored
 * copy, so a send during the read is never rolled back. The resolved snapshot
 * is what the caller should render.
 */
export function hydrateAgentConversation(scope: string): Promise<RestoredAgentConversation> {
  return hydrateSlot(agentConversationStorageKey(scope, null)).then((snapshot) => ({
    scope,
    snapshot,
  }));
}

/** Read one conversation's persisted window once. */
export function hydrateAgentConversationFor(
  scope: string,
  conversationId: string | null,
): Promise<AgentConversationSnapshot> {
  return hydrateSlot(agentConversationStorageKey(scope, conversationId));
}

function hydrateSlot(storageKey: string): Promise<AgentConversationSnapshot> {
  const entry = entryFor(storageKey);
  if (entry.ready) return Promise.resolve(entry.snapshot);
  const pending = reads.get(storageKey);
  if (pending) return pending;
  const read = AsyncStorage.getItem(storageKey)
    .catch(() => null)
    .then((raw) => {
      reads.delete(storageKey);
      if (!entry.dirty && raw) {
        const restored = parseAgentConversationSnapshot(raw);
        if (restored) entry.snapshot = restored;
      }
      entry.ready = true;
      entry.dirty = false;
      scheduleWrite(storageKey);
      return entry.snapshot;
    });
  reads.set(storageKey, read);
  return read;
}

function clearSlot(storageKey: string): void {
  const pending = writes.get(storageKey);
  if (pending) {
    clearTimeout(pending);
    writes.delete(storageKey);
  }
  const entry = entryFor(storageKey);
  entry.snapshot = EMPTY;
  entry.ready = true;
  entry.dirty = false;
  void AsyncStorage.removeItem(storageKey).catch(() => undefined);
}

/**
 * Forget one conversation's stored window, and the legacy mirror with it.
 *
 * Starting a new question makes the fresh chat the active one, so the mirror
 * must not resurrect the previous transcript on the next relaunch. Other
 * conversations keep their own slots and stay resumable from history.
 */
export function clearAgentConversationFor(scope: string, conversationId: string | null): void {
  if (conversationId) clearSlot(agentConversationStorageKey(scope, conversationId));
  clearSlot(agentConversationStorageKey(scope, null));
}
