import { describe, expect, test } from "bun:test";

import { stagedUploadName, uploadStagingScript } from "../agent/lib/upload-staging.ts";

const HASH = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("stagedUploadName", () => {
  test("keeps the original name behind a short hash", () => {
    expect(stagedUploadName(`.eve/attachments/${HASH}/rapport final.pdf`)).toBe(
      "01234567__rapport_final.pdf",
    );
  });

  test("two uploads with the same name stay distinct", () => {
    const first = stagedUploadName(`.eve/attachments/${"a".repeat(64)}/notice.pdf`);
    const second = stagedUploadName(`.eve/attachments/${"b".repeat(64)}/notice.pdf`);
    expect(first).not.toBe(second);
  });

  test("nested paths collapse into one safe name", () => {
    expect(stagedUploadName(`.eve/attachments/${HASH}/sub dir/notes (1).txt`)).toBe(
      "01234567__sub_dir_notes__1_.txt",
    );
  });

  test("a name made only of unsafe characters falls back to file", () => {
    expect(stagedUploadName(`.eve/attachments/${HASH}////`)).toBe("01234567__file");
  });

  test("a path outside the attachment store is still sanitized", () => {
    const name = stagedUploadName("some where/ééé.bin");
    expect(name).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(name.endsWith(".bin")).toBe(true);
  });
});

describe("uploadStagingScript", () => {
  const script = uploadStagingScript();

  test("stages from Eve's attachment store into pharmeazor_uploads", () => {
    expect(script).toContain("attachments='.eve/attachments'");
    expect(script).toContain("uploads='pharmeazor_uploads'");
    expect(script).toContain('mkdir -p "$uploads"');
  });

  test("never overwrites an earlier upload and records the manifest", () => {
    expect(script).toContain('if [ ! -f "$destination" ]; then');
    expect(script).toContain("sha256sum");
    expect(script).toContain("pharmeazor_uploads/manifest.jsonl.tmp");
  });

  test("quotes every variable it expands", () => {
    expect(script).not.toMatch(/\$source(?!")/);
    expect(script).not.toMatch(/\$destination(?!")/);
  });
});
