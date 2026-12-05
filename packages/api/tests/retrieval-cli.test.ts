import { describe, expect, it } from "bun:test";

import { cliCursor } from "../src/workers/retrieval/cli";

describe("cliCursor", () => {
  it("pairs a flag with its value and advances past both", () => {
    const cursor = cliCursor(["--dir", "out", "--apply"]);
    expect(cursor.done).toBe(false);
    expect(cursor.flag).toBe("--dir");
    expect(cursor.value()).toBe("out");
    cursor.advance();
    expect(cursor.flag).toBe("--apply");
    cursor.advance();
    expect(cursor.done).toBe(true);
  });

  it("rejects a missing or flag-shaped value", () => {
    expect(() => cliCursor(["--dir"]).value()).toThrow("Missing value for --dir");
    expect(() => cliCursor(["--dir", "--apply"]).value()).toThrow("Missing value for --dir");
  });
});
