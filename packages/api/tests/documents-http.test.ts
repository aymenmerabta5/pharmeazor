import { describe, expect, it } from "bun:test";

import {
  extractedFileName,
  handleAgentDocumentRequest,
  sourceDocumentVariant,
  SOURCE_SERVED_AS_HEADER,
  type AgentDocumentDependencies,
} from "../src/harness/documents-http";

/**
 * The document route is the boundary between untrusted regulator files and the
 * app origin. Its boundary dependencies are injected, so every branch (auth,
 * origin, failure, content-type downgrade, disposition) is exercised without a
 * database or a session.
 */
const TRUSTED = "https://app.example.test";

const VERIFIED = { userId: "u1", emailVerified: true } as never;
const PDF = {
  bytes: new Uint8Array([37, 80, 68, 70, 45]),
  contentType: "application/pdf",
  fileName: "rcp.pdf",
  contentMarkdown: "# RCP",
} as never;
const HTML = {
  bytes: new Uint8Array([60, 104, 49, 62]),
  contentType: "text/plain",
  fileName: "notice.html",
  contentMarkdown: "# Notice",
} as never;
const DOCX = {
  bytes: new Uint8Array([80, 75]),
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  fileName: "rcp.docx",
  contentMarkdown: "# RCP",
} as never;

interface Harness {
  actor: unknown;
  origin: string | null;
  trusted: boolean;
  source: unknown;
  throws: boolean;
}

function harness(overrides: Partial<Harness> = {}): AgentDocumentDependencies & Harness {
  const state: Harness = {
    actor: VERIFIED,
    origin: TRUSTED,
    trusted: true,
    source: PDF,
    throws: false,
    ...overrides,
  };
  return {
    ...state,
    resolveActor: async () => state.actor as never,
    browserOrigin: () => state.origin,
    trustsOrigin: () => state.trusted,
    resolveDocument: async () => {
      if (state.throws) throw new Error("unavailable");
      return state.source as never;
    },
  };
}

function request(path = "/api/agent/documents?chunk=x", method = "GET"): Request {
  return new Request(`${TRUSTED}${path}`, { method });
}

describe("agent document route", () => {
  it("rejects a non-GET method", async () => {
    const response = await handleAgentDocumentRequest(request(undefined, "POST"), harness());
    expect(response.status).toBe(405);
  });

  it("fails closed when authentication is not configured", async () => {
    const response = await handleAgentDocumentRequest(request(), harness({ origin: null }));
    expect(response.status).toBe(503);
  });

  it("rejects an untrusted origin", async () => {
    const response = await handleAgentDocumentRequest(request(), harness({ trusted: false }));
    expect(response.status).toBe(403);
  });

  it("requires a session", async () => {
    const response = await handleAgentDocumentRequest(request(), harness({ actor: null }));
    expect(response.status).toBe(401);
  });

  it("requires a verified email", async () => {
    const response = await handleAgentDocumentRequest(
      request(),
      harness({ actor: { userId: "u1", emailVerified: false } }),
    );
    expect(response.status).toBe(403);
  });

  it("reports an unavailable document instead of a crash", async () => {
    const response = await handleAgentDocumentRequest(request(), harness({ throws: true }));
    expect(response.status).toBe(503);
  });

  it("returns 404 for a chunk with no document", async () => {
    const response = await handleAgentDocumentRequest(request(), harness({ source: null }));
    expect(response.status).toBe(404);
  });

  it("serves a PDF inline with private caching and no sandbox CSP", async () => {
    const response = await handleAgentDocumentRequest(request(), harness());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(
      "inline; filename=\"rcp.pdf\"; filename*=UTF-8''rcp.pdf",
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toBeNull();
    // A cross-origin client (Expo web) can only read these when exposed.
    expect(response.headers.get("access-control-expose-headers")).toBe(
      "Content-Disposition, X-Source-Served-As",
    );
  });

  it("serves regulator HTML as sandboxed plain text", async () => {
    const response = await handleAgentDocumentRequest(request(), harness({ source: HTML }));

    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  });

  it("forces non-inline types and explicit downloads to attachment", async () => {
    const docx = await handleAgentDocumentRequest(request(), harness({ source: DOCX }));
    expect(docx.headers.get("content-disposition")).toBe(
      "attachment; filename=\"rcp.docx\"; filename*=UTF-8''rcp.docx",
    );

    const forced = await handleAgentDocumentRequest(
      request("/api/agent/documents?chunk=x&download=1"),
      harness(),
    );
    expect(forced.headers.get("content-disposition")).toBe(
      "attachment; filename=\"rcp.pdf\"; filename*=UTF-8''rcp.pdf",
    );
  });

  it("never renders bytes as an inline PDF when they are not one", async () => {
    const response = await handleAgentDocumentRequest(
      request(),
      harness({ source: { ...(PDF as object), bytes: new Uint8Array([60, 104, 49, 62]) } }),
    );

    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("content-disposition")?.startsWith("attachment;")).toBe(true);
  });

  it("encodes a non-ASCII file name instead of crashing the header", async () => {
    const response = await handleAgentDocumentRequest(
      request(),
      harness({ source: { ...(PDF as object), fileName: "ملف.pdf" } }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      "inline; filename=\"___.pdf\"; filename*=UTF-8''%D9%85%D9%84%D9%81.pdf",
    );
  });

  it("falls back to extracted Markdown when no original bytes were read", async () => {
    const response = await handleAgentDocumentRequest(
      request(),
      harness({ source: { ...(PDF as object), bytes: null } }),
    );

    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get(SOURCE_SERVED_AS_HEADER)).toBe("extracted");
    // The Markdown is named honestly, never as the original `.pdf`.
    expect(response.headers.get("content-disposition")).toBe(
      "inline; filename=\"rcp.md\"; filename*=UTF-8''rcp.md",
    );
  });

  it("marks a PDF original as original, inline and downloadable", async () => {
    const inline = await handleAgentDocumentRequest(request(), harness());
    expect(inline.headers.get(SOURCE_SERVED_AS_HEADER)).toBe("original");
    expect(inline.headers.get("content-type")).toBe("application/pdf");
    expect(inline.headers.get("content-disposition")?.startsWith("inline;")).toBe(true);

    const download = await handleAgentDocumentRequest(
      request("/api/agent/documents?chunk=x&download=1"),
      harness(),
    );
    expect(download.headers.get(SOURCE_SERVED_AS_HEADER)).toBe("original");
    expect(download.headers.get("content-type")).toBe("application/pdf");
    expect(download.headers.get("content-disposition")).toBe(
      "attachment; filename=\"rcp.pdf\"; filename*=UTF-8''rcp.pdf",
    );
  });

  it("serves the extracted Markdown on demand even when the original exists", async () => {
    const response = await handleAgentDocumentRequest(
      request("/api/agent/documents?chunk=x&variant=extracted"),
      harness(),
    );

    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get(SOURCE_SERVED_AS_HEADER)).toBe("extracted");
    expect(response.headers.get("content-disposition")).toBe(
      "inline; filename=\"rcp.md\"; filename*=UTF-8''rcp.md",
    );

    const download = await handleAgentDocumentRequest(
      request("/api/agent/documents?chunk=x&variant=extracted&download=1"),
      harness(),
    );
    expect(download.headers.get("content-disposition")).toBe(
      "attachment; filename=\"rcp.md\"; filename*=UTF-8''rcp.md",
    );
  });

  it("refuses an explicit original request when the bytes are unavailable", async () => {
    const response = await handleAgentDocumentRequest(
      request("/api/agent/documents?chunk=x&variant=original"),
      harness({ source: { ...(PDF as object), bytes: null } }),
    );

    expect(response.status).toBe(404);
    const body = (await response.json()) as { code: string };
    expect(body.code).toBe("original_unavailable");
  });

  it("reads only the known variants", () => {
    expect(sourceDocumentVariant(new URLSearchParams("variant=original"))).toBe("original");
    expect(sourceDocumentVariant(new URLSearchParams("variant=extracted"))).toBe("extracted");
    expect(sourceDocumentVariant(new URLSearchParams("variant=other"))).toBeNull();
    expect(sourceDocumentVariant(new URLSearchParams())).toBeNull();
  });

  it("names the extracted Markdown honestly", () => {
    expect(extractedFileName("rcp.pdf")).toBe("rcp.md");
    expect(extractedFileName("notice.html")).toBe("notice.md");
    expect(extractedFileName("already.md")).toBe("already.md");
    expect(extractedFileName("no-extension")).toBe("no-extension.md");
    expect(extractedFileName("   ")).toBe("document.md");
  });
});
