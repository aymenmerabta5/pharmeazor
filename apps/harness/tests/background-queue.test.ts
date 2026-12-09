import { describe, expect, it } from "bun:test";

import { createBackgroundQueue } from "../agent/lib/background-queue.ts";

/**
 * The shared background queue keeps metering and lifecycle callbacks off the
 * turn path. These tests pin its two safety properties: it never grows past
 * its bound, and it retries a transient failure before giving up.
 */

async function waitUntilIdle(queue: { pending(): number }): Promise<void> {
  for (let attempt = 0; attempt < 100 && queue.pending() > 0; attempt += 1) {
    await Bun.sleep(5);
  }
}

describe("background queue", () => {
  it("drops work instead of growing past the bound", async () => {
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = createBackgroundQueue(async () => blocked, {
      name: "bounded",
      maxPending: 1,
      concurrency: 1,
    });

    expect(queue.enqueue("first")).toBe(true);
    expect(queue.enqueue("second")).toBe(false);
    expect(queue.dropped()).toBe(1);

    release?.();
    await queue.flush();
    expect(queue.pending()).toBe(0);
  });

  it("retries a failed send with backoff before succeeding", async () => {
    let attempts = 0;
    const queue = createBackgroundQueue(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("temporarily down");
      },
      {
        name: "retry",
        maxPending: 4,
        retryBaseMs: 1,
        retryMaxMs: 2,
        maxAttempts: 3,
      },
    );

    queue.enqueue("work");
    await waitUntilIdle(queue);
    expect(attempts).toBe(3);
    expect(queue.dropped()).toBe(0);
  });

  it("opens the circuit after repeated failures", async () => {
    let attempts = 0;
    const queue = createBackgroundQueue(
      async () => {
        attempts += 1;
        throw new Error("down");
      },
      {
        name: "circuit",
        maxPending: 10,
        retryBaseMs: 1,
        retryMaxMs: 2,
        maxAttempts: 5,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 5,
      },
    );

    queue.enqueue("a");
    queue.enqueue("b");
    await waitUntilIdle(queue);
    expect(queue.pending()).toBe(0);
    expect(queue.dropped()).toBe(2);
    // The circuit stops the retry storm well before maxAttempts per item.
    expect(attempts).toBeLessThan(5);
  });

  it("flushes everything accepted before shutdown", async () => {
    const sent: string[] = [];
    const queue = createBackgroundQueue(
      async (item: string) => {
        sent.push(item);
      },
      { name: "flush", maxPending: 8 },
    );

    queue.enqueue("one");
    queue.enqueue("two");
    await queue.flush();
    expect(sent).toEqual(["one", "two"]);
    expect(queue.pending()).toBe(0);
  });
});
