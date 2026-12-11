# Source viewer: original first, extracted text only as a labelled fallback

The sources panel opens one cited chunk in a document sheet (web) or dialog
(mobile). The sheet must show the **collected original** - the raw PDF, the raw
text, the raw HTML source - and offer an honest download. The clean Markdown is
a fallback, shown only when the original bytes cannot be read, and always with
an explicit banner.

## The resolution chain

`packages/api/src/adapters/retrieval/source-documents.ts` resolves a chunk id
server-side; the client never supplies a path or URL:

```
chunk id -> artifact -> retrieval_documents row -> metadata.source_document_ids[0]
         -> retrieval_source_files row -> file_path
         -> local corpus (SOURCE_CORPUS_RAW_ROOT) or R2 `collection-lab/raw/<relative>`
```

`servedAs` is `"original"` when bytes were read and `"extracted"` otherwise.
There is no third state: a text original and the extracted Markdown are not
told apart by inspection, only by this decision.

## When a source shows extracted Markdown

`servedAs` is `"extracted"` in exactly these cases:

1. The document metadata carries no `source_document_ids`, or the source
   document id has no `retrieval_source_files` row. `rawPath` is null, so no
   bytes are ever requested.
2. `file_path` cannot be turned into a corpus-relative path (empty, or contains
   `.`/`..` segments).
3. The bytes cannot be read from either store:
   - local: `SOURCE_CORPUS_RAW_ROOT` is missing or unreadable, the file is
     absent, not a regular file, larger than 25 MiB, or a symlink escaping the
     corpus root;
   - R2: `STORAGE_BUCKET` is unset/placeholder, credentials are absent, the
     object is missing, larger than 25 MiB, or the read fails.

A readable original is then served with its own type. `text/html`,
`application/xhtml+xml`, `text/xml`, `application/xml` and `application/json`
are deliberately downgraded to `text/plain` (the viewer shows the raw markup as
text, never executes it). PDF is inline only when the bytes really start with
`%PDF-`. DOCX/XLSX are attachments the viewer cannot preview.

Before this change the fallback was silent for any original whose name looked
textual: the Markdown came back as `text/markdown` under the original name
(`smpc.pdf`) or under `<id>.txt` when no file was known, and the old client
heuristic only flagged non-text extensions. The download link also saved
Markdown as `.pdf`.

## The response contract

`packages/api/src/harness/documents-http.ts` (`handleAgentDocumentRequest`)
now always states what it served:

| Header                          | Value                                     |
| ------------------------------- | ----------------------------------------- |
| `X-Source-Served-As`            | `original` or `extracted`                 |
| `Content-Type`                  | the safe served type                      |
| `Content-Disposition`           | `inline`/`attachment` + the honest name   |
| `Access-Control-Expose-Headers` | `Content-Disposition, X-Source-Served-As` |

Query parameters, all optional, all presentation-only:

- `download=1` - attachment form of whichever form is served.
- `variant=original` - the collected original; **404 `original_unavailable`**
  when the bytes cannot be read, never a silent Markdown answer.
- `variant=extracted` - the clean Markdown, even when the original exists.

The extracted Markdown is always named `.md`, so a downloaded file never lies
about its bytes. Only the chunk id is trusted; the variant cannot select a path.

## What the viewer does

Both surfaces share the same decision (`sourceDocumentPresentation` in
`apps/web/src/features/agent/document-viewer.ts` and
`apps/mobile/src/features/agent/document-viewer.ts`):

| Served form        | Web                              | Mobile                                | Primary download       | Secondary      |
| ------------------ | -------------------------------- | ------------------------------------- | ---------------------- | -------------- |
| PDF original       | inline EmbedPDF                  | explicit download state (no renderer) | original               | extracted text |
| Text original      | scrolled text (HTML/XML as text) | scrolled text                         | original               | none           |
| Other original     | "cannot preview" + download      | "cannot preview" + download           | original               | extracted text |
| Extracted fallback | banner + Markdown                | banner + Markdown                     | extracted text         | none           |
| Unknown form       | text/download + Unknown badge    | text/download + Unknown badge         | generic route download | none           |

The header carries the title, the source name, authority, publication date,
collection date, the served file name and an Original/Extracted/Unknown badge.
When the form is unknown - the response carried no `X-Source-Served-As` and the
type/name cannot decide it - the badge says Unknown and the download is the
generic route one: Markdown is never labelled as the original. All actions are
real links/buttons with accessible names that include the file name, visible
focus rings, logical (start/end) spacing and `dir="auto"` text, so EN/FR/AR
layouts stay correct. The sheet opens from the inline text.

## Tests

- `packages/api/tests/documents-http.test.ts` - the original/extracted decision
  with injected dependencies: a PDF original is inline and downloadable, the
  fallback is marked extracted and named `.md`, `variant=extracted` works on a
  PDF original, `variant=original` fails closed, variants are parsed strictly.
- `apps/web/tests/agent-document-viewer.test.ts` - header parsing, honest
  no-header attribution (`unknown` for unattributable Markdown, never
  `original`), the presentation table (PDF inline + both downloads, text
  original, unsupported, flagged fallback, unknown form), variant URLs.
- `apps/mobile/tests/agent-document-viewer.test.ts` - the same presentation and
  attribution rules for the native surface.

## Known limits

- The route is not exercised against a live corpus mount or R2 credentials in
  this checkout (`SOURCE_CORPUS_RAW_ROOT` data and R2 are operator-side), so the
  real `original` path is proven with injected documents, not real bytes.
- On Expo web the document route may be cross-origin. The route now exposes
  `Content-Disposition` and `X-Source-Served-As` through
  `Access-Control-Expose-Headers`, but the deployment still has to answer the
  request with a CORS origin for the browser to hand the response to the app.
  Native requests are not subject to CORS. If the header is unreadable, the
  client reports Unknown (or Extracted when Markdown under a non-text name is
  certain) and never assumes Original.

## Platform exception: no inline PDF on native mobile

Rendering a PDF original inline is web-only. The native stack has no PDF
engine, and the mobile app deliberately does not add one: a device-dependent
renderer could not be tested here (no device, no emulator), and the brief needs
a reliable reader more than a preview. Mobile therefore shows the exact clicked
passage, an explicit "PDF preview is not available here" notice, and the
authenticated downloads (original primary, extracted text secondary). This is a
native-only limitation, recorded here rather than hidden as a missing parity
item; adding an engine later is a separate, testable change.
