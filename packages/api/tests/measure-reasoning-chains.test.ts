import { describe, expect, it } from "bun:test";

import { resolveLiveGraphIdentity } from "../src/workers/retrieval/measure-reasoning-chains";

const BUILD_ID = "d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a";

describe("live graph identity", () => {
  it("accepts a graph whose every node declares the pinned buildId", () => {
    expect(resolveLiveGraphIdentity([{ buildId: BUILD_ID, nodes: 3187 }], BUILD_ID)).toEqual({
      buildId: BUILD_ID,
      nodes: 3187,
    });
  });

  it("refuses an empty graph instead of measuring an unknown build", () => {
    expect(() => resolveLiveGraphIdentity([], BUILD_ID)).toThrow(/no GraphEntity nodes/u);
  });

  it("refuses another build even when it is the largest group", () => {
    expect(() =>
      resolveLiveGraphIdentity(
        [
          { buildId: "other-build", nodes: 5000 },
          { buildId: BUILD_ID, nodes: 10 },
        ],
        BUILD_ID,
      ),
    ).toThrow(/does not match the artifact/u);
  });

  it("refuses a node group without a buildId", () => {
    expect(() => resolveLiveGraphIdentity([{ buildId: null, nodes: 5 }], BUILD_ID)).toThrow(
      /\(missing\)/u,
    );
  });
});
