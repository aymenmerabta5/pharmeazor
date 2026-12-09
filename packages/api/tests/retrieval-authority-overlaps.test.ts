import { describe, expect, it } from "bun:test";
import { parseAuthorityOverlaps } from "@repo/contracts";

/**
 * The overlap payload is the only place a source disagreement survives to the
 * UI. A tolerant reader must still refuse a half-parsed overlap, because a
 * disagreement that renders as one source is worse than no block at all.
 */
describe("parseAuthorityOverlaps", () => {
  it("parses a reported overlap with both sources and the numeric divergence", () => {
    const overlaps = parseAuthorityOverlaps([
      {
        medicineIds: ["MED001"],
        sectionCodes: ["dosage"],
        claimScope: "clinical",
        entries: [
          {
            chunkId: "a",
            sourceId: "ANPP_RCP",
            sourceName: "ANPP",
            authorityLevel: 1,
            authorityLabel: "Official Algerian",
            claimScope: "clinical",
          },
          {
            chunkId: "b",
            sourceId: "BDPM_FR",
            sourceName: "BDPM",
            authorityLevel: 3,
            authorityLabel: "Foreign institutional",
            claimScope: "clinical",
          },
        ],
        preferredChunkId: "a",
        preferredAuthorityLevel: 1,
        authorityGap: 2,
        numericDivergence: ["500 mg"],
        numbersCompared: true,
      },
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.preferredChunkId).toBe("a");
    expect(overlaps[0]?.entries.map((entry) => entry.authorityLevel)).toEqual([1, 3]);
    expect(overlaps[0]?.numericDivergence).toEqual(["500 mg"]);
  });

  it("is empty when a tool output carries no overlaps", () => {
    expect(parseAuthorityOverlaps(undefined)).toEqual([]);
    expect(parseAuthorityOverlaps({})).toEqual([]);
    expect(parseAuthorityOverlaps([])).toEqual([]);
  });

  it("throws on a half-parsed overlap instead of hiding it", () => {
    expect(() => parseAuthorityOverlaps([{ entries: [] }])).toThrow();
  });
});
