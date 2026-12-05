import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/**
 * Content hashing shared by the retrieval pipeline and its offline workers.
 *
 * Every chunk, artifact and manifest is addressed by a lowercase hex SHA-256,
 * so the digest format lives in one place. `sha256File` streams the file: the
 * graph and corpus artifacts are large enough that reading one into memory just
 * to hash it is wasteful.
 */

export function sha256(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}
