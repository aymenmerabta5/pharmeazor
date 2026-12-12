import { describe, expect, it } from "bun:test";
import {
  annotationForParagraph,
  createMobileAnnotation,
  createMobileAnnotationId,
  resolveParagraphTap,
  updateMobileAnnotation,
  extractMobileAnnotations,
  findQuoteAnchor,
  isMobileAnnotationId,
  isSavedAnnotationBundle,
  mergeMobileAnnotationsIntoBundle,
  mergeMobileAnnotationSets,
  mobileAnnotationSetsEqual,
  parseMobileAnnotation,
  segmentDocumentText,
  serializeMobileAnnotation,
  splitDocumentParagraphs,
  type MobileAnnotation,
  type SavedAnnotationBundle,
} from "../src/features/agent/document-viewer";
import {
  agentAnnotationStorageKey,
  parseStoredMobileAnnotations,
} from "../src/features/agent/annotation-store";

const CHUNK = "ART#2#1";

function annotation(overrides: Partial<MobileAnnotation> = {}): MobileAnnotation {
  return {
    id: "mobile:abc-1",
    chunkId: CHUNK,
    kind: "highlight",
    quote: "la dose est de 270 mg",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("splitDocumentParagraphs", () => {
  it("splits at blank lines and keeps exact offsets", () => {
    const text = "First para.\n\nSecond para\nstill second.\n\n\nThird.";
    const paragraphs = splitDocumentParagraphs(text);
    expect(paragraphs.map((paragraph) => paragraph.text)).toEqual([
      "First para.",
      "Second para\nstill second.",
      "Third.",
    ]);
    for (const paragraph of paragraphs) {
      expect(text.slice(paragraph.start, paragraph.end)).toBe(paragraph.text);
    }
  });

  it("treats whitespace-only lines as separators and a blank-free text as one paragraph", () => {
    expect(splitDocumentParagraphs("a\n   \nb").map((p) => p.text)).toEqual(["a", "b"]);
    expect(splitDocumentParagraphs("one\ntwo")).toEqual([{ start: 0, end: 7, text: "one\ntwo" }]);
    expect(splitDocumentParagraphs("")).toEqual([]);
  });
});

describe("findQuoteAnchor", () => {
  const text = "Posologie\nChez l'enfant de 18 kg, la dose est de 270 mg.\nContre-indications";

  it("locates an exact quote", () => {
    const quote = "la dose est de 270 mg";
    expect(findQuoteAnchor(text, quote)).toEqual({
      start: text.indexOf(quote),
      end: text.indexOf(quote) + quote.length,
    });
  });

  it("locates a quote across collapsed whitespace", () => {
    const found = findQuoteAnchor(text, "Chez l'enfant de 18 kg,\n\n  la dose est de 270 mg.");
    expect(found).not.toBeNull();
    expect(text.slice(found!.start, found!.end)).toBe(
      "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    );
  });

  it("is not length-bounded like the passage anchor", () => {
    const longQuote = `début ${"mot ".repeat(200)}fin`;
    const longText = `avant ${longQuote} après`;
    expect(findQuoteAnchor(longText, longQuote)).toEqual({
      start: 6,
      end: 6 + longQuote.length,
    });
  });

  it("returns null instead of guessing", () => {
    expect(findQuoteAnchor(text, "phrase absente")).toBeNull();
    expect(findQuoteAnchor(text, "  ")).toBeNull();
    expect(findQuoteAnchor("", "texte")).toBeNull();
  });
});

describe("annotationForParagraph and ids", () => {
  it("finds the annotation anchored on a paragraph's exact text", () => {
    const items = [annotation()];
    expect(annotationForParagraph("  la dose est de 270 mg\n", items)?.id).toBe("mobile:abc-1");
    expect(annotationForParagraph("autre paragraphe", items)).toBeNull();
  });

  it("mints prefixed ids and recognises them", () => {
    const id = createMobileAnnotationId(123, "xyz");
    expect(id).toBe("mobile:3f-xyz");
    expect(isMobileAnnotationId(id)).toBe(true);
    expect(isMobileAnnotationId("web-1")).toBe(false);
    expect(isMobileAnnotationId(42)).toBe(false);
  });
});

describe("annotation constructors and paragraph taps", () => {
  it("creates and updates records without dropping identity fields", () => {
    const created = createMobileAnnotation({
      id: "mobile:x",
      chunkId: CHUNK,
      kind: "note",
      quote: "une phrase",
      now: "2026-12-01T10:00:00.000Z",
    });
    expect(created).toEqual({
      id: "mobile:x",
      chunkId: CHUNK,
      kind: "note",
      quote: "une phrase",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    });
    const updated = updateMobileAnnotation(created, {
      kind: "highlight",
      note: "vérifié",
      now: "2026-12-02T10:00:00.000Z",
    });
    expect(updated).toMatchObject({
      id: "mobile:x",
      kind: "highlight",
      note: "vérifié",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-02T10:00:00.000Z",
    });
    // Clearing the note removes the field instead of storing an empty string.
    expect(
      updateMobileAnnotation(updated, { kind: "highlight", now: "2026-12-03T10:00:00.000Z" }),
    ).not.toHaveProperty("note");
  });

  it("resolves a tap to edit, create (annotate mode only), or nothing", () => {
    const items = [annotation()];
    expect(resolveParagraphTap("la dose est de 270 mg", items, false)).toEqual({
      mode: "edit",
      annotationId: "mobile:abc-1",
    });
    expect(resolveParagraphTap("un autre paragraphe", items, false)).toBeNull();
    expect(resolveParagraphTap("un autre paragraphe", items, true)).toEqual({
      mode: "create",
      quote: "un autre paragraphe",
    });
    expect(resolveParagraphTap("   ", items, true)).toBeNull();
  });
});

describe("segmentDocumentText", () => {
  const text = "Alpha bravo.\n\nCharlie delta echo.\n\nFoxtrot.";

  it("returns one plain segment when nothing is marked", () => {
    expect(segmentDocumentText(text, [], null)).toEqual([
      { start: 0, end: text.length, text, annotationId: null, isPassage: false },
    ]);
    expect(segmentDocumentText("", [], null)).toEqual([]);
  });

  it("marks the annotation quote and keeps coverage contiguous", () => {
    const segments = segmentDocumentText(
      text,
      [annotation({ quote: "Charlie delta echo." })],
      null,
    );
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    const marked = segments.filter((segment) => segment.annotationId);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({ text: "Charlie delta echo.", annotationId: "mobile:abc-1" });
  });

  it("marks the passage underneath annotations, annotations winning overlaps", () => {
    const passage = { start: text.indexOf("delta"), end: text.indexOf("delta") + 5 };
    const segments = segmentDocumentText(
      text,
      [annotation({ quote: "Charlie delta echo." })],
      passage,
    );
    expect(segments.some((segment) => segment.isPassage)).toBe(false);
    expect(segments.filter((segment) => segment.annotationId)).toHaveLength(1);

    const passageOnly = segmentDocumentText(text, [], passage);
    expect(passageOnly.filter((segment) => segment.isPassage)).toEqual([
      expect.objectContaining({ text: "delta", annotationId: null }),
    ]);
  });

  it("resolves overlapping annotations deterministically and skips absent quotes", () => {
    const segments = segmentDocumentText(
      text,
      [
        annotation({ id: "mobile:a", quote: "Charlie delta" }),
        annotation({ id: "mobile:b", quote: "Charlie delta echo." }),
        annotation({ id: "mobile:c", quote: "absent du texte" }),
      ],
      null,
    );
    const marked = segments.filter((segment) => segment.annotationId);
    // Same start: the longer span wins; the absent quote is never drawn.
    expect(marked.map((segment) => segment.annotationId)).toEqual(["mobile:b"]);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
  });
});

describe("parseMobileAnnotation", () => {
  it("accepts highlight and note records", () => {
    expect(parseMobileAnnotation(annotation())?.kind).toBe("highlight");
    expect(parseMobileAnnotation(annotation({ kind: "note", note: "vérifier" }))?.note).toBe(
      "vérifier",
    );
    expect(parseMobileAnnotation(annotation(), CHUNK)).not.toBeNull();
  });

  it("rejects web items and malformed records", () => {
    expect(parseMobileAnnotation({ ...annotation(), id: "web-1" })).toBeNull();
    expect(parseMobileAnnotation({ ...annotation(), kind: "ink" })).toBeNull();
    expect(parseMobileAnnotation({ ...annotation(), quote: "  " })).toBeNull();
    expect(parseMobileAnnotation({ ...annotation(), chunkId: "" })).toBeNull();
    expect(parseMobileAnnotation(annotation(), "OTHER#0#0")).toBeNull();
    expect(parseMobileAnnotation({ ...annotation(), updatedAt: "pas une date" })).toBeNull();
    expect(parseMobileAnnotation({ ...annotation(), createdAt: 42 })).toBeNull();
    expect(parseMobileAnnotation(null)).toBeNull();
    expect(parseMobileAnnotation("mobile:x")).toBeNull();
  });
});

const WEB_ITEM = { id: "web-1", type: "highlight", pageIndex: 0 };
const BUNDLE: SavedAnnotationBundle = {
  format: "embedpdf/annotations",
  version: 1,
  pages: [{ id: "page-1" }],
  items: [WEB_ITEM, serializeMobileAnnotation(annotation())],
  resources: { ink: "AQID" },
};

describe("server bundle merge and extract", () => {
  it("extracts only the mobile items, in bundle order", () => {
    expect(extractMobileAnnotations(BUNDLE)).toEqual([annotation()]);
    expect(extractMobileAnnotations(null)).toEqual([]);
  });

  it("preserves web items, pages and resources, replacing only mobile items", () => {
    const replacement = annotation({ id: "mobile:new", note: "à jour" });
    const merged = mergeMobileAnnotationsIntoBundle(BUNDLE, [replacement]);
    expect(isSavedAnnotationBundle(merged)).toBe(true);
    expect(merged.pages).toEqual(BUNDLE.pages);
    expect(merged.resources).toEqual(BUNDLE.resources);
    expect(merged.items).toEqual([WEB_ITEM, serializeMobileAnnotation(replacement)]);
    // Round-trip: extracting the merged bundle returns the mobile set.
    expect(extractMobileAnnotations(merged)).toEqual([replacement]);
  });

  it("deleting every mobile item still keeps the web layer intact", () => {
    const merged = mergeMobileAnnotationsIntoBundle(BUNDLE, []);
    expect(merged.items).toEqual([WEB_ITEM]);
    expect(isSavedAnnotationBundle(merged)).toBe(true);
  });

  it("starts from an empty envelope when the server holds no layer", () => {
    const merged = mergeMobileAnnotationsIntoBundle(null, [annotation()]);
    expect(merged).toEqual({
      format: "embedpdf/annotations",
      version: 1,
      pages: [],
      items: [serializeMobileAnnotation(annotation())],
      resources: {},
    });
    expect(isSavedAnnotationBundle(merged)).toBe(true);
  });
});

describe("mergeMobileAnnotationSets and equality", () => {
  it("unions by id with the newer updatedAt winning, sorted by creation", () => {
    const local = [
      annotation({ id: "mobile:1", updatedAt: "2026-12-02T10:00:00.000Z", note: "local" }),
      annotation({ id: "mobile:2", createdAt: "2026-12-03T10:00:00.000Z" }),
    ];
    const remote = [
      annotation({ id: "mobile:1", updatedAt: "2026-12-01T10:00:00.000Z", note: "remote" }),
      annotation({ id: "mobile:3", createdAt: "2026-11-30T10:00:00.000Z" }),
    ];
    const merged = mergeMobileAnnotationSets(local, remote);
    expect(merged.map((item) => item.id)).toEqual(["mobile:3", "mobile:1", "mobile:2"]);
    expect(merged.find((item) => item.id === "mobile:1")?.note).toBe("local");
  });

  it("detects set equality by id, kind, quote, note and updatedAt", () => {
    const items = [annotation()];
    expect(mobileAnnotationSetsEqual(items, [annotation()])).toBe(true);
    expect(mobileAnnotationSetsEqual(items, [])).toBe(false);
    expect(mobileAnnotationSetsEqual(items, [annotation({ note: "x" })])).toBe(false);
    expect(
      mobileAnnotationSetsEqual(items, [annotation({ updatedAt: "2026-12-02T10:00:00.000Z" })]),
    ).toBe(false);
  });
});

describe("annotation store keys and parsing", () => {
  it("scopes keys by encoded account and chunk", () => {
    const key = agentAnnotationStorageKey("user/1", CHUNK);
    expect(key).toContain(encodeURIComponent("user/1"));
    expect(key).toContain(encodeURIComponent(CHUNK));
    expect(key).not.toBe(agentAnnotationStorageKey("user/2", CHUNK));
    expect(key).not.toBe(agentAnnotationStorageKey("user/1", "OTHER#0#0"));
    expect(key.startsWith("pharmeazor:agent-annotations:v1:")).toBe(true);
  });

  it("parses a stored list and drops malformed entries", () => {
    const raw = JSON.stringify([annotation(), { ...annotation(), id: "web-1" }, { nope: true }]);
    expect(parseStoredMobileAnnotations(raw)).toEqual([annotation()]);
    expect(parseStoredMobileAnnotations("pas du json")).toBeNull();
    expect(parseStoredMobileAnnotations("{}")).toBeNull();
  });

  it("caps the stored list", () => {
    const many = Array.from({ length: 205 }, (_, index) => annotation({ id: `mobile:n${index}` }));
    const parsed = parseStoredMobileAnnotations(JSON.stringify(many));
    expect(parsed).toHaveLength(200);
    expect(parsed?.[0]?.id).toBe("mobile:n5");
  });
});
