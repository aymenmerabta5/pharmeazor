import {
  SANDBOX_ATTACHMENTS_DIRECTORY,
  SANDBOX_UPLOADS_DIRECTORY,
  SANDBOX_UPLOADS_MANIFEST,
} from "./sandbox-contract.ts";

/**
 * Mirrors the files the user uploads into `pharmeazor_uploads`.
 *
 * Eve already copies every file attached to a user message into
 * `.eve/attachments/<hash>/<name>` before the first model step, so the bytes
 * are in the sandbox and readable. This module makes them easy to work with:
 * it flattens them into one directory with a readable name, keeps the original
 * name and checksum in a manifest, and never overwrites an earlier upload.
 *
 * The mirror is additive and idempotent. Re-running it after every turn costs
 * one shell command, copies only files it has not seen, and rebuilds the
 * manifest deterministically from what is on disk.
 */

/** Characters a staged file name may keep; everything else becomes `_`. */
const UNSAFE_NAME_CHARACTERS = /[^A-Za-z0-9._-]/g;

/** How much of the attachment hash prefixes a staged name. */
const HASH_PREFIX_LENGTH = 8;

/**
 * The readable, collision-free name of one staged attachment.
 *
 * The attachment store names files `<hash>/<original name>`, and two uploads
 * can share a name, so the short hash stays as the prefix. The result is
 * restricted to characters that are safe in a shell word and in JSON.
 */
export function stagedUploadName(sourcePath: string): string {
  const prefix = `${SANDBOX_ATTACHMENTS_DIRECTORY}/`;
  const relative = sourcePath.startsWith(prefix) ? sourcePath.slice(prefix.length) : sourcePath;
  const [hash, ...rest] = relative.split("/");
  const rawName = rest.join("/") || "file";
  const name = rawName.replace(UNSAFE_NAME_CHARACTERS, "_").replace(/^_+|_+$/g, "") || "file";
  const shortHash = (hash ?? "").replace(UNSAFE_NAME_CHARACTERS, "").slice(0, HASH_PREFIX_LENGTH);
  return shortHash ? `${shortHash}__${name}` : name;
}

/**
 * The POSIX shell program that stages the uploads and rewrites the manifest.
 *
 * It runs inside the sandbox, so binary files are copied by the shell instead
 * of travelling through the model. Every path is quoted, and a staged name
 * only contains `[A-Za-z0-9._-]`, so the manifest lines are valid JSON.
 */
export function uploadStagingScript(): string {
  return [
    "set -eu",
    `attachments='${SANDBOX_ATTACHMENTS_DIRECTORY}'`,
    `uploads='${SANDBOX_UPLOADS_DIRECTORY}'`,
    'mkdir -p "$uploads"',
    'if [ -d "$attachments" ]; then',
    '  find "$attachments" -type f | while IFS= read -r source; do',
    '    relative=${source#"$attachments"/}',
    "    hash=${relative%%/*}",
    "    name=${relative#*/}",
    "    short=$(printf '%s' \"$hash\" | cut -c1-8)",
    "    safe=$(printf '%s' \"$name\" | tr -c 'A-Za-z0-9._-' '_')",
    '    destination="$uploads/${short}__${safe}"',
    '    if [ ! -f "$destination" ]; then',
    '      cp "$source" "$destination"',
    "    fi",
    "  done",
    "fi",
    "{",
    '  for staged in "$uploads"/*; do',
    '    [ -f "$staged" ] || continue',
    '    case "$staged" in *manifest.jsonl*) continue;; esac',
    "    checksum=$(sha256sum \"$staged\" | cut -d' ' -f1)",
    "    size=$(wc -c < \"$staged\" | tr -d ' ')",
    '    printf \'{"path":"%s","sha256":"%s","bytes":%s}\\n\' "$staged" "$checksum" "$size"',
    "  done",
    `} > '${SANDBOX_UPLOADS_MANIFEST}.tmp'`,
    `mv '${SANDBOX_UPLOADS_MANIFEST}.tmp' '${SANDBOX_UPLOADS_MANIFEST}'`,
  ].join("\n");
}
