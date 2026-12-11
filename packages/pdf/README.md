# @repo/pdf

Server-side PDF generation via `@react-pdf/renderer` + `qrcode` + `dejavu-fonts-ttf`.

## Templates

- `InvoiceTemplate` — A4 portrait, items table, totals, notes
- `CertificateTemplate` — A4 landscape, border styles, QR verification
- `AgreementTemplate` — A4 landscape, multi-party, signatures

## Borders

`classic | formal | minimal | modern | ornate | premium` in `src/borders/`

## Usage (server)

```ts
import {
  generateQRCodeDataUrl,
  generateVerificationCode,
  InvoiceTemplate,
  renderPdfToBuffer,
} from "@repo/pdf";
import { createElement } from "react";

const code = generateVerificationCode();
const qr = await generateQRCodeDataUrl(`https://example.com/verify/${code}`);
const buffer = await renderPdfToBuffer(
  createElement(InvoiceTemplate, {
    data: { ...exampleInvoiceData, verificationCode: code, qrCodeDataUrl: qr },
  }),
);
// buffer is Node Buffer — persist to S3 or return base64
```

## API route (Next.js)

The generated `/api/pdf` route requires an authenticated session before it
consumes the body. It accepts only bounded JSON, enforces depth/item/text and
per-actor admission limits, caps rendered output, and returns generic internal
errors. The generated admission counter is deliberately process-local: run one
web replica (the production Compose profile constrains this), keep Docker at one replica, or
replace it with a shared transactional admission adapter before scaling. The
capability resolver rejects Vercel because a serverless fleet cannot enforce
these limits globally. Do not replace the route with an unbounded
`request.json()` handler.

Use `renderPdfToBuffer` for server rendering. It admits at most two calls,
serializes font setup and rendering, and reloads local font faces for each
document so Arabic shaping state cannot leak between requests. A full renderer
returns `PdfRenderBusyError`, mapped by the HTTP route to a retryable 429.

## Client (web)

```ts
import { usePdf } from "@repo/pdf/client/usePdf";
const { generate } = usePdf();
await generate({ template: "invoice", data: exampleInvoiceData });
```

## Expo (mobile)

Do NOT bundle `@react-pdf/renderer` on device. Fetch the PDF from the
authenticated server endpoint, write it to the cache with `expo-file-system`,
and hand it to the platform with `expo-sharing` (see
`apps/mobile/src/features/agent/source-document.ts` for the same
download-then-share pattern):

```ts
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

const file = await File.downloadFileAsync(url, directory, { headers });
await Sharing.shareAsync(file.uri);
```

## Validation

The package is typechecked and linted with the rest of the monorepo
(`bun run typecheck`, `bun run lint`); templates are plain `.tsx` rendered by
`@react-pdf/renderer`.
