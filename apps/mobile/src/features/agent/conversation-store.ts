import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatMessage } from "./model";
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
  /** AsyncStorage was read for this scope, so writes may start. */
  ready: boolean;
  /** The snapshot changed before the read finished, so the read must not win. */
  dirty: boolean;
}

const scopes = new Map<string, ScopeEntry>();
const reads = new Map<string, Promise<RestoredAgentConversation>>();
const writes = new Map<string, ReturnType<typeof setTimeout>>();

function entryFor(scope: string): ScopeEntry {
  const existing = scopes.get(scope);
  if (existing) return existing;
  const created: ScopeEntry = { snapshot: EMPTY, ready: false, dirty: false };
  scopes.set(scope, created);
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
  return scopes.get(scope)?.snapshot ?? EMPTY;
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

function parseMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  const { id, role, text } = value;
  if (typeof id !== "number" || !Number.isFinite(id)) return null;
  if (role !== "user" && role !== "assistant") return null;
  if (typeof text !== "string") return null;
  if (role === "user") return { id, role, text };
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

function parseSnapshot(raw: string): AgentConversationSnapshot | null {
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

function scheduleWrite(scope: string): void {
  const entry = scopes.get(scope);
  if (!entry?.ready) return;
  const pending = writes.get(scope);
  if (pending) clearTimeout(pending);
  writes.set(
    scope,
    setTimeout(() => {
      writes.delete(scope);
      const current = scopes.get(scope);
      if (!current) return;
      const snapshot: AgentConversationSnapshot = {
        session: current.snapshot.session,
        messages: current.snapshot.messages.slice(-MAX_STORED_MESSAGES),
      };
      void AsyncStorage.setItem(
        STORAGE_PREFIX + encodeURIComponent(scope),
        JSON.stringify(snapshot),
      ).catch(() => undefined);
    }, WRITE_DELAY_MS),
  );
}

/** Record a snapshot; before hydration finishes it only marks the scope dirty. */
export function saveAgentConversation(scope: string, snapshot: AgentConversationSnapshot): void {
  const entry = entryFor(scope);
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
  scheduleWrite(scope);
}

/**
 * Read the persisted window once per scope.
 *
 * A conversation that already changed in this process wins over the stored
 * copy, so a send during the read is never rolled back. The resolved snapshot
 * is what the caller should render.
 */
export function hydrateAgentConversation(scope: string): Promise<RestoredAgentConversation> {
  const entry = entryFor(scope);
  if (entry.ready) return Promise.resolve({ scope, snapshot: entry.snapshot });
  const pending = reads.get(scope);
  if (pending) return pending;
  const read = AsyncStorage.getItem(STORAGE_PREFIX + encodeURIComponent(scope))
    .catch(() => null)
    .then((raw) => {
      reads.delete(scope);
      if (!entry.dirty && raw) {
        const restored = parseSnapshot(raw);
        if (restored) entry.snapshot = restored;
      }
      entry.ready = true;
      entry.dirty = false;
      scheduleWrite(scope);
      return { scope, snapshot: entry.snapshot };
    });
  reads.set(scope, read);
  return read;
}
