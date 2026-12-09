/**
 * A bounded in-memory queue for best-effort network work.
 *
 * Hooks and instrumentation run on the turn path, so awaiting their network
 * calls adds latency to every turn and a slow or down peer can hold the turn
 * open. This queue accepts work synchronously, sends it in the background with
 * exponential backoff, and trips a circuit breaker after repeated failures so a
 * dead peer is not hammered by every event.
 *
 * The queue is deliberately small: it never grows past `maxPending`, drops new
 * work instead of buffering without bound, and `flush()` drains what is left
 * for shutdown. Dropped work is counted, not silently forgotten; callers that
 * need an audit trail should log the counter.
 */

export interface BackgroundQueueOptions {
  /** Label used in diagnostics. */
  readonly name: string;
  /** Maximum number of items waiting to be sent. */
  readonly maxPending: number;
  /** How many sends may run at once. Defaults to 1. */
  readonly concurrency?: number;
  /** First retry delay. Defaults to 1 second. */
  readonly retryBaseMs?: number;
  /** Longest retry delay. Defaults to 60 seconds. */
  readonly retryMaxMs?: number;
  /** Attempts per item, including the first. Defaults to 4. */
  readonly maxAttempts?: number;
  /** Consecutive failures that open the circuit. Defaults to 5. */
  readonly circuitFailureThreshold?: number;
  /** How long the circuit stays open. Defaults to 60 seconds. */
  readonly circuitCooldownMs?: number;
  /** Observes a dropped item, for logging without the payload. */
  readonly onDrop?: (reason: "overflow" | "exhausted" | "circuit", attempts: number) => void;
}

export interface BackgroundQueue<T> {
  /** Adds one item. Returns false when the queue is full and dropped it. */
  enqueue(item: T): boolean;
  /** Sends everything pending now and waits until the queue is empty. */
  flush(): Promise<void>;
  /** Items waiting plus sends in flight. */
  pending(): number;
  /** Items the queue gave up on since it was created. */
  dropped(): number;
}

interface PendingItem<T> {
  readonly item: T;
  attempts: number;
  notBefore: number;
}

export function createBackgroundQueue<T>(
  send: (item: T) => Promise<void>,
  options: BackgroundQueueOptions,
): BackgroundQueue<T> {
  const maxPending = Math.max(1, options.maxPending);
  const concurrency = Math.max(1, options.concurrency ?? 1);
  const retryBaseMs = Math.max(1, options.retryBaseMs ?? 1_000);
  const retryMaxMs = Math.max(retryBaseMs, options.retryMaxMs ?? 60_000);
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const circuitFailureThreshold = Math.max(1, options.circuitFailureThreshold ?? 5);
  const circuitCooldownMs = Math.max(0, options.circuitCooldownMs ?? 60_000);

  const queue: PendingItem<T>[] = [];
  const idleWaiters: Array<() => void> = [];
  let active = 0;
  let consecutiveFailures = 0;
  let circuitOpenUntil = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let flushing = false;
  let dropped = 0;

  function drop(reason: "overflow" | "exhausted" | "circuit", attempts: number): void {
    dropped += 1;
    options.onDrop?.(reason, attempts);
  }

  function isIdle(): boolean {
    return active === 0 && queue.length === 0;
  }

  function settleIdleWaiters(): void {
    if (!isIdle()) return;
    for (const resolve of idleWaiters.splice(0)) resolve();
  }

  function scheduleRetry(delayMs: number): void {
    if (retryTimer !== undefined || delayMs <= 0) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      drain();
    }, delayMs);
    // The retry must never keep the process alive on its own; a real shutdown
    // calls flush(), which sends what is pending immediately.
    retryTimer.unref?.();
  }

  function drain(): void {
    const now = Date.now();
    if (!flushing && now < circuitOpenUntil) {
      scheduleRetry(circuitOpenUntil - now);
      settleIdleWaiters();
      return;
    }

    while (active < concurrency && queue.length > 0) {
      const next = queue[0]!;
      if (!flushing && next.notBefore > now) {
        scheduleRetry(next.notBefore - now);
        break;
      }
      queue.shift();
      active += 1;
      void send(next.item)
        .then(
          () => {
            consecutiveFailures = 0;
          },
          () => {
            consecutiveFailures += 1;
            const attempts = next.attempts + 1;
            if (flushing) {
              drop("exhausted", attempts);
            } else if (attempts >= maxAttempts) {
              drop("exhausted", attempts);
            } else if (consecutiveFailures >= circuitFailureThreshold) {
              circuitOpenUntil = Date.now() + circuitCooldownMs;
              drop("circuit", attempts);
            } else {
              queue.push({
                item: next.item,
                attempts,
                notBefore: Date.now() + Math.min(retryMaxMs, retryBaseMs * 2 ** attempts),
              });
            }
          },
        )
        .finally(() => {
          active -= 1;
          drain();
          settleIdleWaiters();
        });
    }
    settleIdleWaiters();
  }

  return {
    enqueue(item) {
      if (queue.length + active >= maxPending) {
        drop("overflow", 0);
        return false;
      }
      queue.push({ item, attempts: 0, notBefore: 0 });
      drain();
      return true;
    },
    flush() {
      flushing = true;
      circuitOpenUntil = 0;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      for (const pending of queue) pending.notBefore = 0;
      drain();
      if (isIdle()) return Promise.resolve();
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },
    pending() {
      return queue.length + active;
    },
    dropped() {
      return dropped;
    },
  };
}
