import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const { hnswEfSearch, RETRIEVAL_LIMITS } = retrieval;

/**
 * pgvector's HNSW scan returns at most `hnsw.ef_search` tuples, whatever the
 * SQL LIMIT says. Leaving the default of 40 truncated the 50-candidate dense
 * arm to 40 rows on 47 of the 50 benchmark questions and dropped a chunk whose
 * exact rank was 6. These tests pin the headroom that keeps the arm full.
 */
describe("hnsw candidate depth", () => {
  it("gives the shipped dense arm headroom above its limit", () => {
    const efSearch = hnswEfSearch(RETRIEVAL_LIMITS.denseCandidates);
    expect(efSearch).toBeGreaterThan(RETRIEVAL_LIMITS.denseCandidates);
    expect(efSearch).toBe(100);
  });

  it("never asks for fewer than a hundred candidates", () => {
    expect(hnswEfSearch(1)).toBe(100);
    expect(hnswEfSearch(12)).toBe(100);
    expect(hnswEfSearch(50)).toBe(100);
  });

  it("scales with a deeper arm", () => {
    expect(hnswEfSearch(150)).toBe(300);
    expect(hnswEfSearch(400)).toBe(800);
  });

  it("stays inside pgvector's accepted range", () => {
    // pgvector rejects ef_search above 1000, which would turn a deep arm into
    // a failed query rather than a slow one.
    expect(hnswEfSearch(600)).toBe(1000);
    expect(hnswEfSearch(5000)).toBe(1000);
  });
});
