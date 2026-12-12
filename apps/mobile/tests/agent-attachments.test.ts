import { describe, expect, test } from "bun:test";
import {
  buildAttachmentParts,
  bytesToBase64,
  resolvedAttachmentMediaType,
  stageAttachments,
  type AgentAttachment,
  type AgentAttachmentAsset,
} from "../src/features/agent/model";
import { createEveClient, type EveTransport } from "../src/lib/eve-protocol";

const MB = 1024 * 1024;

function asset(overrides: Partial<AgentAttachmentAsset>): AgentAttachmentAsset {
  return { name: "note.pdf", uri: "file:///tmp/note.pdf", size: 1024, ...overrides };
}

function staged(assets: readonly AgentAttachmentAsset[]): AgentAttachment[] {
  let counter = 0;
  return stageAttachments([], assets, () => `file-${++counter}`);
}

describe("agent attachment staging", () => {
  test("accepts a declared media type case-insensitively", () => {
    const [item] = staged([asset({ mimeType: "Application/PDF" })]);
    expect(item?.error).toBeUndefined();
    expect(item?.mediaType).toBe("application/pdf");
  });

  test("falls back to the extension when the picker reports no type", () => {
    expect(resolvedAttachmentMediaType("leaflet.DOCX")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(resolvedAttachmentMediaType("photo.JPEG", "")).toBe("image/jpeg");
    expect(resolvedAttachmentMediaType("mystery.bin", "application/octet-stream")).toBe(
      "application/octet-stream",
    );
    const [item] = staged([asset({ name: "leaflet.docx", mimeType: undefined })]);
    expect(item?.error).toBeUndefined();
    expect(item?.mediaType).toContain("wordprocessingml");
  });

  test("gives images a preview from their local uri", () => {
    const [image, pdf] = staged([
      asset({ name: "scan.png", mimeType: "image/png", uri: "file:///tmp/scan.png" }),
      asset({ name: "note.pdf", mimeType: "application/pdf" }),
    ]);
    expect(image?.previewUrl).toBe("file:///tmp/scan.png");
    expect(pdf?.previewUrl).toBeUndefined();
  });

  test("marks empty, unsupported and oversized files with their error codes", () => {
    const [empty] = staged([asset({ size: 0 })]);
    expect(empty?.error).toBe("empty");

    const [unsupported] = staged([
      asset({ name: "setup.exe", mimeType: "application/x-msdownload" }),
    ]);
    expect(unsupported?.error).toBe("unsupported");

    const [noType] = staged([asset({ name: "archive.zip", mimeType: undefined })]);
    expect(noType?.error).toBe("unsupported");

    const [tooLarge] = staged([asset({ size: 10 * MB + 1 })]);
    expect(tooLarge?.error).toBe("tooLarge");

    const atLimit = staged([asset({ size: 10 * MB })]);
    expect(atLimit[0]?.error).toBeUndefined();
  });

  test("enforces the 12 MB total across ready files only", () => {
    const items = staged([
      asset({ name: "a.pdf", size: 7 * MB }),
      asset({ name: "b.pdf", size: 6 * MB }),
      asset({ name: "c.pdf", size: 1 * MB }),
    ]);
    expect(items.map((item) => item.error)).toEqual([undefined, "totalTooLarge", undefined]);
  });

  test(" caps ready files at eight and refused files do not consume a slot", () => {
    const refused = asset({ name: "bad.exe", mimeType: "application/x-msdownload" });
    const ready = Array.from({ length: 8 }, (_, index) =>
      asset({ name: `f${index}.txt`, mimeType: "text/plain", size: 10 }),
    );
    const items = staged([refused, ...ready, asset({ name: "extra.txt", mimeType: "text/plain" })]);
    expect(items[0]?.error).toBe("unsupported");
    expect(items.slice(1, 9).every((item) => item.error === undefined)).toBe(true);
    expect(items[9]?.error).toBe("tooMany");
  });

  test("keeps staging on top of the current list and its running total", () => {
    let counter = 0;
    const createId = (): string => `file-${++counter}`;
    const first = stageAttachments([], [asset({ size: 11 * MB })], createId);
    expect(first[0]?.error).toBe("tooLarge");
    const second = stageAttachments(first, [asset({ name: "ok.pdf", size: 10 * MB })], createId);
    // The refused 11 MB file does not count toward the total, so a file at
    // the per-file limit still stages on top of it.
    expect(second[1]?.error).toBeUndefined();
  });
});

describe("agent attachment parts", () => {
  test("builds data-url file parts for ready items and skips the rest", async () => {
    const items = staged([
      asset({ name: "note.pdf", mimeType: "application/pdf" }),
      asset({ name: "bad.exe", mimeType: "application/x-msdownload" }),
      asset({ name: "gone.txt", mimeType: "text/plain" }),
    ]);
    const parts = await buildAttachmentParts(items, async (item) => {
      if (item.name === "gone.txt") throw new Error("unreadable");
      return "QUJD";
    });
    expect(parts).toEqual([
      {
        type: "file",
        mediaType: "application/pdf",
        filename: "note.pdf",
        data: "data:application/pdf;base64,QUJD",
      },
    ]);
  });

  test("falls back to octet-stream when a ready item has no media type", async () => {
    const items: AgentAttachment[] = [
      { id: "x", name: "blob", mediaType: "", size: 3, uri: "file:///tmp/blob" },
    ];
    const [part] = await buildAttachmentParts(items, async () => "QUJD");
    expect(part?.mediaType).toBe("application/octet-stream");
    expect(part?.data).toBe("data:application/octet-stream;base64,QUJD");
  });

  test("encodes bytes as base64", () => {
    expect(bytesToBase64(new Uint8Array([]))).toBe("");
    expect(bytesToBase64(new Uint8Array([65]))).toBe("QQ==");
    expect(bytesToBase64(new Uint8Array([65, 66]))).toBe("QUI=");
    expect(bytesToBase64(new Uint8Array([65, 66, 67]))).toBe("QUJD");
    expect(bytesToBase64(new TextEncoder().encode("hello"))).toBe("aGVsbG8=");
  });
});

describe("Eve wire shape for attachments", () => {
  function transport(captured: { body?: string }): EveTransport {
    return {
      async request(_path, input) {
        if (input.method === "POST") {
          captured.body = input.body;
          return Response.json(
            { ok: true, sessionId: "wrun_files", deliveryId: "d_1" },
            { status: 202, headers: { "x-eve-session-id": "wrun_files" } },
          );
        }
        const body =
          JSON.stringify({
            at: "2026-11-08T10:00:00.000Z",
            facts: [
              {
                type: "content.completed",
                data: { partId: "part_0", kind: "text", phase: "reply", value: "Read it." },
              },
              {
                type: "turn.settled",
                data: { turnId: "turn_0", outcome: "completed", reply: ["part_0"] },
              },
              { type: "delivery.settled", data: { deliveryId: "d_1", outcome: "handled" } },
            ],
          }) + "\n";
        return new Response(body, {
          status: 200,
          headers: { "content-type": "application/x-ndjson", "x-eve-stream-tail-index": "0" },
        });
      },
    };
  }

  test("sends text and file parts as one message array, like the web surface", async () => {
    const captured: { body?: string } = {};
    const result = await createEveClient(transport(captured)).invoke(
      [
        { type: "text", text: "  Summarize this leaflet.  " },
        {
          type: "file",
          mediaType: "application/pdf",
          filename: "leaflet.pdf",
          data: "data:application/pdf;base64,QUJD",
        },
      ],
      null,
      { timeoutMs: 1_000 },
    );
    expect(result.message).toBe("Read it.");
    expect(JSON.parse(captured.body ?? "{}")).toEqual({
      message: [
        { type: "text", text: "Summarize this leaflet." },
        {
          type: "file",
          mediaType: "application/pdf",
          filename: "leaflet.pdf",
          data: "data:application/pdf;base64,QUJD",
        },
      ],
    });
  });

  test("sends an attachment-only message without a text part", async () => {
    const captured: { body?: string } = {};
    await createEveClient(transport(captured)).invoke(
      [
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          data: "data:text/plain;base64,QUJD",
        },
      ],
      null,
      { timeoutMs: 1_000 },
    );
    expect(JSON.parse(captured.body ?? "{}")).toEqual({
      message: [
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          data: "data:text/plain;base64,QUJD",
        },
      ],
    });
  });

  test("keeps the plain-string body for text-only messages", async () => {
    const captured: { body?: string } = {};
    await createEveClient(transport(captured)).invoke("Hello", null, { timeoutMs: 1_000 });
    expect(captured.body).toBe(JSON.stringify({ message: "Hello" }));
  });

  test("refuses a file part without inline data before any request", async () => {
    const captured: { body?: string } = {};
    await expect(
      createEveClient(transport(captured)).invoke(
        [{ type: "file", mediaType: "application/pdf", filename: "x.pdf", data: "" }],
        null,
        { timeoutMs: 1_000 },
      ),
    ).rejects.toThrow("media type and inline data");
    expect(captured.body).toBeUndefined();
  });
});
