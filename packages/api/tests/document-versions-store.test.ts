import { afterAll, describe, expect, it, mock } from "bun:test";

import * as database from "@repo/database";

import type {
  DocumentVersionsResponse,
  LiveDocumentMetadata,
  VersionRow,
} from "../src/retrieval/document-versions-http";

/**
 * The real `readVersionsFromStore` (the SQL projection, the count and the
 * 20-version bound) is not injectable, so this file replaces only the `db`
 * export of `@repo/database` with a query-shaped fake and drives the public
 * handler with every other dependency injected. The fake records the selected
 * columns and the call order, so the projection the panel depends on is
 * asserted, not assumed.
 */

interface QueryStore {
  rows: VersionRow[];
  total: number | null;
  projections: string[];
}

const store: QueryStore = { rows: [], total: 0, projections: [] };

function fakeDatabase() {
  return {
    select(fields: Record<string, unknown>) {
      const projection = Object.keys(fields).sort();
      store.projections.push(projection.join(","));
      const counting = projection.length === 1 && projection[0] === "total";
      return {
        from() {
          return {
            where() {
              if (counting) {
                return Promise.resolve(store.total === null ? [] : [{ total: store.total }]);
              }
              return {
                orderBy() {
                  return {
                    limit: async (limit: number) => store.rows.slice(0, limit),
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

mock.module("@repo/database", () => ({ ...database, db: fakeDatabase() }));
const { handleDocumentVersionsRequest } = await import("../src/retrieval/document-versions-http");

afterAll(() => {
  mock.restore();
});

const TRUSTED = "https://app.example.test";
const CHUNK = "MED013__SRC_ANPP__DOC001__smpc#posologie-0#0";
const ARTIFACT = "MED013__SRC_ANPP__RCP";
const IDENTITY = {
  chunkId: CHUNK,
  artifactId: ARTIFACT,
  documentId: "MED013__SRC_ANPP__DOC001",
  title: "RCP AMOXIL",
  sourceId: "SRC_ANPP",
  sourceName: "ANPP",
  authorityLevel: 1,
  contentSha256: "c".repeat(64),
  externalUrl: null,
  rawPath: null,
  fileName: "rcp.md",
  contentType: "text/markdown",
  contentMarkdown: "current text",
};
const LIVE: LiveDocumentMetadata = {
  publicationDate: null,
  collectedAt: null,
  revisionDate: null,
  updatedAt: new Date("2026-12-10T00:00:00.000Z"),
};

function version(index: number, content = `old ${index}`): VersionRow {
  return {
    versionId: `${ARTIFACT}:${String(index).padStart(64, "a")}`,
    artifactId: ARTIFACT,
    documentId: "MED013__SRC_ANPP__DOC001",
    contentSha256: String(index).padStart(64, "a"),
    supersededBySha256: "c".repeat(64),
    publicationDate: new Date("2024-01-02T00:00:00.000Z"),
    collectedAt: null,
    revisionDate: null,
    supersededAt: new Date(`2026-12-${String((index % 28) + 1).padStart(2, "0")}T09:00:00.000Z`),
    snapshot: { title: "RCP AMOXIL", contentMarkdown: content },
  };
}

function request(): Request {
  return new Request(`${TRUSTED}/api/agent/documents/versions?chunk=${encodeURIComponent(CHUNK)}`);
}

async function body(): Promise<DocumentVersionsResponse> {
  const response = await handleDocumentVersionsRequest(request(), {
    resolveActor: async () => ({ userId: "u1", emailVerified: true }) as never,
    browserOrigin: () => TRUSTED,
    trustsOrigin: () => true,
    resolveIdentity: async () => IDENTITY,
    readLiveDocument: async () => LIVE,
  });
  expect(response.status).toBe(200);
  return (await response.json()) as DocumentVersionsResponse;
}

describe("real versions store read", () => {
  it("projects the archived columns and reports the full count", async () => {
    store.rows = [version(2), version(1)];
    store.total = 2;
    store.projections = [];

    const payload = await body();

    expect(store.projections).toEqual([
      "artifactId,collectedAt,contentSha256,documentId,publicationDate,revisionDate,snapshot,supersededAt,supersededBySha256,versionId",
      "total",
    ]);
    expect(payload.versions.map((entry) => entry.contentMarkdown)).toEqual(["old 2", "old 1"]);
    expect(payload.versions[0]?.title).toBe("RCP AMOXIL");
    expect(payload.versions[0]?.supersededAt).toBe("2026-12-03T09:00:00.000Z");
    expect(payload.total).toBe(2);
    expect(payload.truncated).toBe(false);
  });

  it("bounds the page at 20 rows and flags the longer history", async () => {
    store.rows = Array.from({ length: 20 }, (_, index) => version(index));
    store.total = 21;

    const payload = await body();

    expect(payload.versions).toHaveLength(20);
    expect(payload.total).toBe(21);
    expect(payload.truncated).toBe(true);
  });

  it("falls back to the page length when the count is unavailable", async () => {
    store.rows = [version(1)];
    store.total = null;

    const payload = await body();

    expect(payload.total).toBe(1);
    expect(payload.truncated).toBe(false);
  });
});
