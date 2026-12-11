import { describe, expect, it } from "bun:test";

import {
  handleDocumentVersionsRequest,
  type DocumentVersionsDependencies,
  type DocumentVersionsResponse,
  type LiveDocumentMetadata,
  type VersionPage,
  type VersionRow,
} from "../src/retrieval/document-versions-http";

/**
 * The versions route is the boundary that exposes a document's archived
 * history to an authenticated reader. Its dependencies are injected, so every
 * branch (method, origin, session, verification, resolution, store failure,
 * bounds) is exercised without a database or a session.
 */
const TRUSTED = "https://app.example.test";
const CHUNK = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";

const VERIFIED = { userId: "u1", emailVerified: true } as never;
const UNVERIFIED = { userId: "u1", emailVerified: false } as never;
const IDENTITY = {
  artifactId: "MED001__SRC_ANPP_RCP__DOC001__smpc",
  documentId: "DOC001",
  title: "PARACETAMOL 500 mg",
  contentMarkdown: "current text",
  contentSha256: "c".repeat(64),
} as never;
const LIVE: LiveDocumentMetadata = {
  publicationDate: new Date("2024-01-02T00:00:00.000Z"),
  collectedAt: null,
  revisionDate: null,
  updatedAt: new Date("2026-01-03T10:00:00.000Z"),
};

function version(index: number, content = `old ${index}`): VersionRow {
  return {
    versionId: `v-${index}`,
    artifactId: "MED001__SRC_ANPP_RCP__DOC001__smpc",
    documentId: "DOC001",
    contentSha256: index.toString(16).padStart(64, "a"),
    supersededBySha256: "c".repeat(64),
    publicationDate: new Date("2020-02-03T00:00:00.000Z"),
    collectedAt: null,
    revisionDate: null,
    supersededAt: new Date(`2026-01-${String((index % 28) + 1).padStart(2, "0")}T09:00:00.000Z`),
    snapshot: { title: "PARACETAMOL 500 mg", contentMarkdown: content },
  };
}

interface Harness {
  actor: unknown;
  origin: string | null;
  trusted: boolean;
  identity: unknown;
  live: LiveDocumentMetadata | null;
  page: VersionPage;
  storeThrows: boolean;
}

function harness(overrides: Partial<Harness> = {}): DocumentVersionsDependencies & Harness {
  const state: Harness = {
    actor: VERIFIED,
    origin: TRUSTED,
    trusted: true,
    identity: IDENTITY,
    live: LIVE,
    page: { rows: [version(1)], total: 1 },
    storeThrows: false,
    ...overrides,
  };
  return {
    ...state,
    resolveActor: async () => state.actor as never,
    browserOrigin: () => state.origin,
    trustsOrigin: () => state.trusted,
    resolveIdentity: async () => state.identity as never,
    readLiveDocument: async () => state.live,
    readVersions: async () => {
      if (state.storeThrows) throw new Error("database unavailable");
      return state.page;
    },
  };
}

function request(method = "GET"): Request {
  return new Request(`${TRUSTED}/api/agent/documents/versions?chunk=${encodeURIComponent(CHUNK)}`, {
    method,
  });
}

async function body(response: Response): Promise<DocumentVersionsResponse> {
  return (await response.json()) as DocumentVersionsResponse;
}

describe("document versions route", () => {
  it("rejects a non-GET method", async () => {
    const response = await handleDocumentVersionsRequest(request("POST"), harness());
    expect(response.status).toBe(405);
  });

  it("fails closed when authentication is not configured", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness({ origin: null }));
    expect(response.status).toBe(503);
  });

  it("rejects an untrusted origin", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness({ trusted: false }));
    expect(response.status).toBe(403);
  });

  it("requires a session", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness({ actor: null }));
    expect(response.status).toBe(401);
  });

  it("requires a verified email", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness({ actor: UNVERIFIED }));
    expect(response.status).toBe(403);
  });

  it("returns 404 for a chunk with no document", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness({ identity: null }));
    expect(response.status).toBe(404);
  });

  it("maps a store failure to 503 instead of a crash", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness({ storeThrows: true }));
    expect(response.status).toBe(503);
  });

  it("returns the live document and its history, privately cached", async () => {
    const response = await handleDocumentVersionsRequest(request(), harness());
    const payload = await body(response);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(payload.ok).toBe(true);
    expect(payload.artifactId).toBe(IDENTITY.artifactId);
    expect(payload.documentId).toBe("DOC001");
    expect(payload.current.contentMarkdown).toBe("current text");
    expect(payload.current.contentSha256).toBe("c".repeat(64));
    expect(payload.versions).toHaveLength(1);
    expect(payload.versions[0]?.contentMarkdown).toBe("old 1");
    expect(payload.total).toBe(1);
    expect(payload.truncated).toBe(false);
  });

  it("keeps regulator dates day-shaped and event times as timestamps", async () => {
    const payload = await body(await handleDocumentVersionsRequest(request(), harness()));

    expect(payload.current.publicationDate).toBe("2024-01-02");
    expect(payload.current.updatedAt).toBe("2026-01-03T10:00:00.000Z");
    expect(payload.versions[0]?.publicationDate).toBe("2020-02-03");
    expect(payload.versions[0]?.supersededAt).toMatch(/^2026-01-\d{2}T09:00:00\.000Z$/);
  });

  it("flags a page of a longer history", async () => {
    const rows = Array.from({ length: 20 }, (_, index) => version(index));
    const payload = await body(
      await handleDocumentVersionsRequest(request(), harness({ page: { rows, total: 21 } })),
    );

    expect(payload.versions).toHaveLength(20);
    expect(payload.total).toBe(21);
    expect(payload.truncated).toBe(true);
  });

  it("flags content cut at the 200k bound, per document and per version", async () => {
    const oversized = "x".repeat(200_001);
    const payload = await body(
      await handleDocumentVersionsRequest(
        request(),
        harness({
          identity: { ...(IDENTITY as object), contentMarkdown: oversized },
          page: { rows: [version(1, oversized)], total: 1 },
        }),
      ),
    );

    expect(payload.current.truncated).toBe(true);
    expect(payload.current.contentMarkdown).toHaveLength(200_000);
    expect(payload.versions[0]?.truncated).toBe(true);
    expect(payload.versions[0]?.contentMarkdown).toHaveLength(200_000);
    expect(payload.truncated).toBe(false);
  });
});
