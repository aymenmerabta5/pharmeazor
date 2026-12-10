/**
 * Print the superseded versions of one document artifact.
 *
 * `retrieval_documents` keeps only the live row; every re-import whose content
 * changed archives the previous row in `retrieval_document_versions`. This
 * read-only worker makes that history visible, newest first.
 *
 *   bun run retrieval:document-history <artifact-id>
 */
import { pool } from "@repo/database";
import { readDocumentHistory } from "./import-documents";

const artifactId = process.argv.slice(2).find((argument) => !argument.startsWith("-"));

if (!artifactId) {
  console.error("usage: bun run retrieval:document-history <artifact-id>");
  process.exitCode = 1;
} else {
  const versions = await readDocumentHistory(artifactId);
  console.log(JSON.stringify({ artifactId, versions: versions.length, rows: versions }, null, 2));
}

await pool.end();
