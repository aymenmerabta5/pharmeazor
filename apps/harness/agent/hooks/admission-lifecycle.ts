import { createHash } from "node:crypto";
import { defineHook } from "eve/hooks";

import { createBackgroundQueue } from "../lib/background-queue.ts";
import {
  applicationOrigin,
  configuredInternalSecret,
  signInternalRequest,
  INTERNAL_SIGNATURE_HEADER,
  INTERNAL_TIMESTAMP_HEADER,
} from "../lib/internal-auth.ts";

const CALLBACK_METHOD = "POST";
const CALLBACK_PATH = "/api/agent/internal/harness-lifecycle";
const CALLBACK_TIMEOUT_MS = 5_000;
const HEARTBEAT_INTERVAL_MS = 60_000;
// Stream v27 ends work with one event that carries an outcome. A manual
// compaction is forwarded as `context.settled`; threshold compactions are not.
const TERMINAL_EVENTS = new Set(["turn.settled", "session.ended"]);
const LEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
// A session that stopped producing events keeps no entry forever. The map is
// also capped so a long-lived process cannot grow it without bound.
const SESSION_STATE_TTL_MS = 6 * 60 * 60_000;
const MAX_TRACKED_SESSIONS = 1_000;
const MAX_QUEUED_CALLBACKS = 256;

interface LifecycleContext {
  readonly session: {
    readonly id: string;
    readonly auth: {
      readonly current?: { readonly attributes?: unknown } | null;
      readonly initiator?: { readonly attributes?: unknown } | null;
    };
  };
  readonly position: { readonly line: number; readonly index: number };
  readonly now: Date;
}

type JsonObject = Record<string, unknown>;

/** One callback waiting to be delivered. The timestamp is signed at send time. */
interface LifecycleCallback {
  readonly eventAt: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly eveSessionId: string;
  readonly leaseId?: string;
  readonly terminal: boolean;
}

/**
 * Per-session bookkeeping.
 *
 * `lastQueuedAt` (not `lastSuccessAt`) gates heartbeats because the send now
 * runs in the background: without it, every event arriving while the first
 * callback is in flight would queue another heartbeat.
 */
interface SessionState {
  lastEventAt: number;
  lastQueuedAt: number;
  lastSuccessAt: number;
  consecutiveFailures: number;
  retryAfter: number;
  compacting: boolean;
  manualCompactionChangeId?: string;
}

const sessionStates = new Map<string, SessionState>();

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sessionState(sessionId: string, now: number): SessionState {
  let state = sessionStates.get(sessionId);
  if (!state) {
    state = {
      lastEventAt: now,
      lastQueuedAt: 0,
      lastSuccessAt: 0,
      consecutiveFailures: 0,
      retryAfter: 0,
      compacting: false,
    };
    sessionStates.set(sessionId, state);
  }
  return state;
}

/** Drops sessions that went quiet and keeps the map under its hard cap. */
function pruneSessionStates(now: number): void {
  for (const [sessionId, state] of sessionStates) {
    if (now - state.lastEventAt > SESSION_STATE_TTL_MS) sessionStates.delete(sessionId);
  }
  while (sessionStates.size > MAX_TRACKED_SESSIONS) {
    const oldest = sessionStates.keys().next();
    if (oldest.done) break;
    sessionStates.delete(oldest.value);
  }
}

/**
 * v27 has no event ids: `(line, index)` identifies an event. The application's
 * append-only replay fence still keys on one string, so derive a stable id from
 * the same position the authenticated tail probe reports. Keep this derivation
 * in sync with `packages/api/src/harness/admission-stream.ts`.
 */
function evePositionEventId(
  sessionId: string,
  position: { readonly line: number; readonly index: number },
): string {
  const session = createHash("sha256").update(sessionId, "utf8").digest("base64url").slice(0, 22);
  return "evt_" + String(position.line) + "_" + String(position.index) + "_" + session;
}

function admissionLeaseId(ctx: LifecycleContext): string | undefined {
  for (const principal of [ctx.session.auth.current, ctx.session.auth.initiator]) {
    const attributes = principal?.attributes;
    if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) continue;
    const candidate = Reflect.get(attributes, "eveAdmissionLeaseId");
    if (typeof candidate === "string" && LEASE_ID_PATTERN.test(candidate)) return candidate;
  }
  return undefined;
}

function recordSuccess(callback: LifecycleCallback): void {
  const state = sessionStates.get(callback.eveSessionId);
  if (!state) return;
  state.lastSuccessAt = Date.now();
  state.consecutiveFailures = 0;
  state.retryAfter = 0;
  if (callback.terminal) sessionStates.delete(callback.eveSessionId);
}

function recordFailure(callback: LifecycleCallback): void {
  const state = sessionStates.get(callback.eveSessionId);
  if (!state) return;
  state.consecutiveFailures += 1;
  // The queue retries with its own backoff; this per-session gate keeps new
  // events from piling duplicate callbacks onto the same failing session.
  state.retryAfter = Date.now() + Math.min(60_000, 5_000 * 2 ** state.consecutiveFailures);
}

/**
 * Delivers one lifecycle callback.
 *
 * The body is rebuilt on every attempt so a retry carries a fresh timestamp
 * instead of one the receiver would reject as stale after five minutes.
 */
async function sendLifecycleCallback(callback: LifecycleCallback): Promise<void> {
  const origin = applicationOrigin();
  const secret = configuredInternalSecret();
  if (!origin || !secret) throw new Error("The Eve lifecycle callback is not configured.");
  try {
    const body = JSON.stringify({
      eventAt: callback.eventAt,
      eventId: callback.eventId,
      eventType: callback.eventType,
      eveSessionId: callback.eveSessionId,
      leaseId: callback.leaseId,
    });
    const timestamp = String(Date.now());
    const signature = signInternalRequest(secret, timestamp, CALLBACK_METHOD, CALLBACK_PATH, body);
    const response = await fetch(new URL(CALLBACK_PATH, origin), {
      method: CALLBACK_METHOD,
      headers: {
        "Content-Type": "application/json",
        [INTERNAL_SIGNATURE_HEADER]: signature,
        [INTERNAL_TIMESTAMP_HEADER]: timestamp,
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(CALLBACK_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error("The application rejected the Eve lifecycle callback");
    recordSuccess(callback);
  } catch (error) {
    recordFailure(callback);
    throw error;
  }
}

/**
 * Bounded background delivery.
 *
 * The callback is primary lifecycle authority, but callback downtime must not
 * fail or slow model work: the application fail-closes expired bound leases by
 * inspecting Eve's authenticated durable stream tail before admission. The
 * queue therefore retries with backoff, trips a circuit breaker when the
 * application is down, and drops rather than growing without bound.
 */
const lifecycleQueue = createBackgroundQueue(sendLifecycleCallback, {
  name: "eve-lifecycle-callback",
  maxPending: MAX_QUEUED_CALLBACKS,
  concurrency: 2,
  maxAttempts: 3,
  circuitFailureThreshold: 5,
  circuitCooldownMs: 60_000,
  onDrop: (reason, attempts) => {
    console.warn("admission-lifecycle: callback dropped", { reason, attempts });
  },
});

function notifyApplication(event: { readonly type: string }, ctx: LifecycleContext): void {
  const now = Date.now();
  pruneSessionStates(now);

  const state = sessionState(ctx.session.id, now);
  state.lastEventAt = now;
  const compactionSettled = event.type === "context.settled" && state.compacting;
  const terminal = TERMINAL_EVENTS.has(event.type) || compactionSettled;

  if (
    !terminal &&
    event.type !== "session.started" &&
    event.type !== "context.started" &&
    now - Math.max(state.lastSuccessAt, state.lastQueuedAt) < HEARTBEAT_INTERVAL_MS
  ) {
    return;
  }
  if (!terminal && now < state.retryAfter) return;

  state.lastQueuedAt = now;
  const queued = lifecycleQueue.enqueue({
    eventAt: ctx.now.toISOString(),
    eventId: evePositionEventId(ctx.session.id, ctx.position),
    eventType: event.type,
    eveSessionId: ctx.session.id,
    // Eve control routes do not accept forwardedPrincipal. During compaction,
    // the prior turn's caller snapshot can therefore contain a stale lease.
    // Omit it and let the application select only its already-bound compact
    // lease after observing context.started.
    ...(state.compacting ? {} : { leaseId: admissionLeaseId(ctx) }),
    terminal,
  });
  if (!queued) {
    const state = sessionStates.get(ctx.session.id);
    if (state) state.consecutiveFailures += 1;
  }
  if (terminal) {
    // The queue keeps the last callback alive; the bookkeeping is disposable.
    state.compacting = false;
    state.manualCompactionChangeId = undefined;
  }
}

export default defineHook({
  events: {
    async "*"(event, ctx) {
      const data = isObject(event.data) ? event.data : {};
      const kind = typeof data.kind === "string" ? data.kind : null;
      const changeId = typeof data.changeId === "string" ? data.changeId : null;
      const contextChange = event.type === "context.started" || event.type === "context.settled";
      const state = sessionState(ctx.session.id, Date.now());

      if (contextChange && kind !== "compaction") return;
      if (event.type === "context.started") {
        // A manual compaction is a control delivery. A threshold compaction is
        // part of a running turn and leaves that turn's lease alone.
        if (data.cause === undefined || changeId === null) return;
        state.manualCompactionChangeId = changeId;
        state.compacting = true;
      } else if (event.type === "context.settled") {
        if (changeId === null || state.manualCompactionChangeId !== changeId) return;
      }

      notifyApplication(event, ctx);
    },
  },
});
