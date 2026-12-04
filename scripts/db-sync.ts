/// <reference types="bun-types" />
/**
 * Team database sync through the private R2 bucket.
 *
 * The local stack gives every developer their own Postgres and Neo4j volumes.
 * That is the right default for isolation, but it means the register, the
 * retrieval chunks, and the embeddings drift between machines. This tool
 * shares a consistent Postgres snapshot and rebuilds Neo4j from it.
 *
 * Neo4j is deliberately not copied. It is a derived projection of Postgres
 * (`docs/KG.md`), Neo4j Community has no replication, and copying a live data
 * directory is unsupported. The registry graph is rebuilt locally with the
 * existing `retrieval:graph:{build,apply}` workers after the restore, and a
 * pull reconciles it even when the Postgres restore was skipped.
 *
 * Change detection is a logical content fingerprint, never a hash of the
 * Docker volume: a live volume always changes, and the graph is derived. The
 * fingerprint hashes every row under fixed text settings, so a restored
 * database on another machine produces the same value.
 *
 *   bun run db:sync status
 *   bun run db:sync push --label registry-2026-12-04
 *   bun run db:sync pull --yes
 *   bun run db:sync list
 *   bun run db:sync graph
 *   bun run db:sync restore --file .db-sync/backups/backup.dump --yes
 *
 * A snapshot contains the whole database, including password hashes and OAuth
 * account rows. The bucket must stay private. Session and verification rows are
 * excluded by default; `--include-ephemeral` keeps them.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { S3Client } from "bun";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const ENV_FILE = join(ROOT, ".env.local");
const STATE_DIR = join(ROOT, ".db-sync");
const INCOMING_DIR = join(STATE_DIR, "incoming");
const BACKUP_DIR = join(STATE_DIR, "backups");
const MANIFEST_DIR = join(STATE_DIR, "manifests");
const DEFAULT_PREFIX = "db-snapshots";
const DEFAULT_KEEP = 5;
const POSTGRES_SERVICE = "postgres";
const NEO4J_SERVICE = "neo4j";
const SNAPSHOT_SCHEMA_VERSION = 2;
const FINGERPRINT_ALGORITHM = "pg-hashtextextended-v1";
const FINGERPRINT_GUCS =
  "PGOPTIONS=-c timezone=UTC -c datestyle=ISO,YMD -c extra_float_digits=3 -c bytea_output=hex";
const EPHEMERAL_TABLES = ["sessions", "verifications", "rate_limits"] as const;
const COUNTED_TABLES = [
  "retrieval_products",
  "retrieval_documents",
  "retrieval_chunks",
  "retrieval_chunk_terms",
  "retrieval_aliases",
  "users",
  "accounts",
  "plans",
  "subscriptions",
] as const;

type Command = "status" | "push" | "pull" | "list" | "graph" | "restore" | "prune" | "help";

interface Options {
  readonly command: Command;
  readonly label: string | null;
  readonly file: string | null;
  readonly manifest: string | null;
  readonly yes: boolean;
  readonly dryRun: boolean;
  readonly json: boolean;
  readonly noGraph: boolean;
  readonly noBackup: boolean;
  readonly keepDump: boolean;
  readonly schemaOnly: boolean;
  readonly includeEphemeral: boolean;
  readonly force: boolean;
  readonly forceLatest: boolean;
  readonly keep: number;
}

interface RunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface GitInfo {
  readonly commit: string | null;
  readonly branch: string | null;
  readonly dirty: boolean;
}

interface DatabaseSummary {
  readonly database: string;
  readonly user: string;
  readonly serverVersion: string;
  readonly sizeBytes: number;
  readonly tableCount: number;
  readonly schemaHash: string;
  readonly counts: Record<string, number>;
  readonly extensions: Record<string, string>;
  readonly tables: readonly string[];
}

interface ContentFingerprint {
  readonly algorithm: string;
  readonly hash: string;
  readonly tables: Record<string, string>;
}

interface SyncState {
  readonly schemaVersion: number;
  readonly database: string;
  readonly label: string;
  readonly contentHash: string;
  readonly syncedAt: string;
  readonly direction: "push" | "pull";
}

type SyncStatus = "in-sync" | "remote-ahead" | "local-ahead" | "diverged" | "unknown";

interface SyncComparison {
  readonly status: SyncStatus;
  readonly localChanged: boolean | null;
  readonly remoteChanged: boolean | null;
}

interface SnapshotManifest {
  readonly schemaVersion: number;
  readonly kind: "postgres-snapshot";
  readonly label: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly database: {
    readonly name: string;
    readonly user: string;
    readonly serverVersion: string;
    readonly sizeBytes: number;
    readonly tableCount: number;
    readonly schemaHash: string;
    readonly extensions: Record<string, string>;
  };
  readonly git: GitInfo;
  readonly counts: Record<string, number>;
  readonly content: ContentFingerprint;
  readonly dump: {
    readonly key: string;
    readonly bytes: number;
    readonly sha256: string;
  };
  readonly options: {
    readonly schemaOnly: boolean;
    readonly excludedTableData: readonly string[];
  };
}

interface RemoteStore {
  readonly client: S3Client;
  readonly bucket: string;
  readonly prefix: string;
  readonly database: string;
}

interface RestoreResult {
  readonly tables: number;
  readonly counts: Record<string, number>;
}

function parseDotenv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    const key = match[1];
    let value = match[2]?.trim() ?? "";
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    values.set(key, value);
  }
  return values;
}

function loadEnvironment(): void {
  if (!existsSync(ENV_FILE)) return;
  const values = parseDotenv(readFileSync(ENV_FILE, "utf8"));
  for (const [key, value] of values) {
    if (process.env[key] === undefined && !value.startsWith("REPLACE_WITH")) {
      process.env[key] = value;
    }
  }
}

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && !value.startsWith("REPLACE_WITH") ? value : undefined;
}

function requireEnv(name: string): string {
  const value = env(name);
  if (!value || value.startsWith("REPLACE_WITH")) {
    throw new Error(`${name} is not configured. See docs/DB_SYNC.md.`);
  }
  return value;
}

function sanitizeSegment(value: string, fallback = "snapshot"): string {
  const sanitized = value
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 120);
  return sanitized || fallback;
}

function snapshotLabel(now: Date, commit: string | null, user: string): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const sha = commit ? commit.slice(0, 7) : "nogit";
  return sanitizeSegment(`${stamp}-${sha}-${user}`, stamp);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "?";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function quoteIdent(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function normalizeEndpoint(
  raw: string,
  bucket: string,
): { endpoint: string; virtualHostedStyle: boolean } {
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("S3_ENDPOINT must use HTTPS");
  if (url.username || url.password) {
    throw new Error("S3_ENDPOINT must not embed credentials");
  }
  if (url.search || url.hash) {
    throw new Error("S3_ENDPOINT must not carry a query string or fragment");
  }
  const path = url.pathname.replace(/\/+$/, "");
  const virtualHostedStyle = url.hostname.startsWith(`${bucket}.`);
  if (virtualHostedStyle) {
    if (path && path !== "/") {
      throw new Error("S3_ENDPOINT must not carry a path in virtual-hosted style");
    }
    return { endpoint: `${url.protocol}//${url.host}`, virtualHostedStyle: true };
  }
  if (path === `/${bucket}`) {
    return { endpoint: `${url.protocol}//${url.host}`, virtualHostedStyle: false };
  }
  if (path && path !== "/") {
    throw new Error(
      "S3_ENDPOINT must be the account-level endpoint, optionally ending in /<bucket>",
    );
  }
  return { endpoint: `${url.protocol}//${url.host}`, virtualHostedStyle: false };
}

function run(
  command: string,
  args: readonly string[],
  options: { readonly allowFailure?: boolean } = {},
): RunResult {
  const result = spawnSync(command, [...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const status = result.status ?? 1;
  const stdout = String(result.stdout ?? "");
  const stderr = String(result.stderr ?? "");
  if (result.error) {
    if (!options.allowFailure) {
      throw new Error(`${command} could not start: ${result.error.message}`);
    }
    return { status: 1, stdout, stderr: stderr || result.error.message };
  }
  if (status !== 0 && !options.allowFailure) {
    const detail = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${status})${detail ? `:\n${detail}` : ""}`,
    );
  }
  return { status, stdout, stderr };
}

function compose(args: readonly string[]): RunResult {
  return run("docker", ["compose", "--env-file", ENV_FILE, ...args]);
}

function composeAllowFailure(args: readonly string[]): RunResult {
  return run("docker", ["compose", "--env-file", ENV_FILE, ...args], { allowFailure: true });
}

function bunRun(script: string, args: readonly string[] = []): RunResult {
  return run(process.execPath, ["run", script, ...args]);
}

function assertDocker(): void {
  const result = run("docker", ["info"], { allowFailure: true });
  if (result.status !== 0) {
    throw new Error(
      "The Docker daemon is not reachable. Start Docker Desktop or the Docker service first.",
    );
  }
}

function assertServiceRunning(service: string): void {
  const result = composeAllowFailure(["ps", "-q", service]);
  if (result.status !== 0 || !result.stdout.trim()) {
    throw new Error(
      `The ${service} service is not running. Start it with: docker compose --env-file .env.local up -d ${service}`,
    );
  }
}

function assertLocalPostgresTarget(): void {
  const host = env("POSTGRES_HOST") ?? "localhost";
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(
      `db:sync manages the local Docker Postgres only, but POSTGRES_HOST=${host}. ` +
        "Use pg_dump/pg_restore directly for a remote database.",
    );
  }
  const database = requireEnv("POSTGRES_DB");
  if (database === "postgres" || database.startsWith("template")) {
    throw new Error(`Refusing to sync the maintenance database ${database}.`);
  }
  const url = env("DATABASE_URL");
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("DATABASE_URL is not a valid URL");
    }
    if (!["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)) {
      throw new Error(
        `DATABASE_URL points at ${parsed.hostname}, but db:sync only manages the local Docker Postgres.`,
      );
    }
    const urlDatabase = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
    if (urlDatabase !== database) {
      throw new Error(
        `DATABASE_URL uses database ${urlDatabase}, but POSTGRES_DB is ${database}. ` +
          "Make them match before syncing.",
      );
    }
  }
}

function psqlRows(database: string, sql: string, execOptions: readonly string[] = []): string[][] {
  const result = compose([
    "exec",
    "-T",
    ...execOptions,
    POSTGRES_SERVICE,
    "psql",
    "-U",
    requireEnv("POSTGRES_USER"),
    "-d",
    database,
    "-At",
    "-F",
    "\t",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    sql,
  ]);
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

function psqlJson<T>(database: string, sql: string): T {
  const rows = psqlRows(database, sql);
  const text = rows[0]?.[0];
  if (!text) throw new Error("PostgreSQL returned an empty JSON result");
  return JSON.parse(text) as T;
}

function readDatabaseSummary(database = requireEnv("POSTGRES_DB")): DatabaseSummary {
  const identity = psqlRows(
    database,
    "SELECT current_database(), current_user, current_setting('server_version');",
  )[0];
  if (!identity || identity.length < 3) {
    throw new Error("Could not read the Postgres identity");
  }
  const size = Number.parseInt(
    psqlRows(database, "SELECT pg_database_size(current_database());")[0]?.[0] ?? "0",
    10,
  );
  const tables = psqlRows(
    database,
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;`,
  ).map((row) => row[0] ?? "");
  const tableSet = new Set(tables);
  const schemaRows = psqlRows(
    database,
    `SELECT table_name, column_name, data_type, is_nullable, coalesce(column_default, '')
       FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position;`,
  );
  const extensions = Object.fromEntries(
    psqlRows(database, "SELECT extname, extversion FROM pg_extension ORDER BY extname;").map(
      (row) => [row[0] ?? "", row[1] ?? ""],
    ),
  );
  const counted = COUNTED_TABLES.filter((table) => tableSet.has(table));
  const counts =
    counted.length === 0
      ? {}
      : psqlJson<Record<string, number>>(
          database,
          `SELECT json_build_object(${counted
            .map((table) => `'${table}', (SELECT count(*) FROM ${quoteIdent(table)})`)
            .join(", ")});`,
        );
  const schemaText = [
    ...schemaRows.map((row) => row.join("\u0001")),
    ...Object.entries(extensions).map(([name, version]) => `${name}\u0001${version}`),
  ].join("\u0002");
  return {
    database: identity[0] ?? database,
    user: identity[1] ?? "",
    serverVersion: identity[2] ?? "",
    sizeBytes: Number.isFinite(size) ? size : 0,
    tableCount: tables.length,
    schemaHash: createHash("sha256").update(schemaText, "utf8").digest("hex"),
    counts,
    extensions,
    tables,
  };
}

/**
 * Hash the logical contents of every table, not the files on disk.
 *
 * A live Postgres volume always changes (WAL, statistics, temp files), so
 * hashing the volume bytes can never answer "is this the same data?". Each
 * row is rendered with its native text output and folded into an
 * order-independent 64-bit hash; the per-table hashes are then combined with
 * the schema hash. The same rows restored on another machine produce the same
 * fingerprint.
 *
 * Tables excluded from the dump (sessions and friends by default) contribute a
 * constant marker, so a login does not make two databases look different.
 */
function readContentFingerprint(
  database: string,
  summary: DatabaseSummary,
  scope: { schemaOnly: boolean; excludedTableData: readonly string[] },
): ContentFingerprint {
  const excluded = new Set(scope.excludedTableData);
  const included = scope.schemaOnly ? [] : summary.tables.filter((table) => !excluded.has(table));
  const tables: Record<string, string> = {};
  if (!scope.schemaOnly) {
    for (const table of summary.tables) {
      if (excluded.has(table)) tables[table] = "excluded";
    }
  }
  if (included.length > 0) {
    const sql = included
      .map(
        (table) => `SELECT '${table.replace(/'/g, "''")}' AS table_name,
       s.row_count::text AS row_count,
       md5(s.row_count::text || ':' || s.row_total::text) AS table_hash
  FROM (SELECT count(*) AS row_count,
               coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) AS row_total
          FROM public.${quoteIdent(table)} AS t) AS s`,
      )
      .join("\nUNION ALL\n");
    for (const row of psqlRows(database, sql, ["-e", FINGERPRINT_GUCS])) {
      if (row.length !== 3) continue;
      const [table, , tableHash] = row;
      if (table && tableHash && included.includes(table)) tables[table] = tableHash;
    }
  }
  const lines = scope.schemaOnly
    ? "schema-only"
    : Object.keys(tables)
        .sort()
        .map((table) => `${table}\u0001${tables[table]}`)
        .join("\u0002");
  const hash = createHash("sha256")
    .update(`${FINGERPRINT_ALGORITHM}\u0003${summary.schemaHash}\u0003${lines}`, "utf8")
    .digest("hex");
  return { algorithm: FINGERPRINT_ALGORITHM, hash, tables };
}

function compareFingerprints(
  local: ContentFingerprint,
  remote: ContentFingerprint,
): { changed: string[]; localOnly: string[]; remoteOnly: string[] } {
  const localTables = new Set(Object.keys(local.tables));
  const remoteTables = new Set(Object.keys(remote.tables));
  const changed: string[] = [];
  for (const table of [...localTables].sort()) {
    if (!remoteTables.has(table)) continue;
    if (local.tables[table] !== remote.tables[table]) changed.push(table);
  }
  return {
    changed,
    localOnly: [...localTables].filter((table) => !remoteTables.has(table)).sort(),
    remoteOnly: [...remoteTables].filter((table) => !localTables.has(table)).sort(),
  };
}

/**
 * Three-way comparison against the last synced fingerprint.
 *
 * Two-way equality says whether the databases match; the baseline says who
 * moved. Without it, a pull cannot tell "the team published new data" from
 * "I have unpushed work", and it would silently overwrite the latter.
 */
function classifySync(
  localHash: string,
  remoteHash: string | null,
  state: SyncState | null,
): SyncComparison {
  if (remoteHash === null) {
    return {
      status: "unknown",
      localChanged: state ? localHash !== state.contentHash : null,
      remoteChanged: null,
    };
  }
  if (localHash === remoteHash) {
    return { status: "in-sync", localChanged: false, remoteChanged: false };
  }
  if (!state) {
    return { status: "unknown", localChanged: null, remoteChanged: null };
  }
  const localChanged = localHash !== state.contentHash;
  const remoteChanged = remoteHash !== state.contentHash;
  if (localChanged && remoteChanged) return { status: "diverged", localChanged, remoteChanged };
  if (localChanged) return { status: "local-ahead", localChanged, remoteChanged };
  if (remoteChanged) return { status: "remote-ahead", localChanged, remoteChanged };
  return { status: "unknown", localChanged, remoteChanged };
}

function describeSync(status: SyncStatus): string {
  switch (status) {
    case "in-sync":
      return "in sync";
    case "remote-ahead":
      return "snapshot is newer; run pull";
    case "local-ahead":
      return "local is newer; run push";
    case "diverged":
      return "both changed; reconcile before syncing";
    default:
      return "no sync baseline";
  }
}

async function readSyncState(database: string): Promise<SyncState | null> {
  try {
    const value = JSON.parse(
      await readFile(join(STATE_DIR, "state.json"), "utf8"),
    ) as Partial<SyncState>;
    if (
      value.schemaVersion !== 1 ||
      value.database !== database ||
      typeof value.label !== "string" ||
      !value.label ||
      typeof value.contentHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.contentHash) ||
      typeof value.syncedAt !== "string" ||
      (value.direction !== "push" && value.direction !== "pull")
    ) {
      return null;
    }
    return value as SyncState;
  } catch {
    return null;
  }
}

async function writeSyncState(
  database: string,
  label: string,
  contentHash: string,
  direction: "push" | "pull",
): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  const state: SyncState = {
    schemaVersion: 1,
    database,
    label,
    contentHash,
    syncedAt: new Date().toISOString(),
    direction,
  };
  await writeFile(join(STATE_DIR, "state.json"), `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function readGitInfo(): GitInfo {
  const commit = run("git", ["rev-parse", "HEAD"], { allowFailure: true });
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { allowFailure: true });
  const status = run("git", ["status", "--porcelain"], { allowFailure: true });
  return {
    commit: commit.status === 0 ? commit.stdout.trim() || null : null,
    branch: branch.status === 0 ? branch.stdout.trim() || null : null,
    dirty: status.status === 0 && status.stdout.trim().length > 0,
  };
}

function currentUser(): string {
  try {
    return userInfo().username;
  } catch {
    return env("USERNAME") ?? env("USER") ?? "developer";
  }
}

function remoteStore(): RemoteStore {
  const bucket = env("DB_SYNC_BUCKET") ?? requireEnv("STORAGE_BUCKET");
  const { endpoint, virtualHostedStyle } = normalizeEndpoint(requireEnv("S3_ENDPOINT"), bucket);
  const prefix = (env("DB_SYNC_PREFIX") ?? DEFAULT_PREFIX)
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
  if (!prefix) throw new Error("DB_SYNC_PREFIX cannot be empty");
  if (prefix.split("/").some((part) => part === ".." || part === "")) {
    throw new Error("DB_SYNC_PREFIX must be a safe object-key prefix");
  }
  return {
    client: new S3Client({
      accessKeyId: requireEnv("S3_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("S3_SECRET_ACCESS_KEY"),
      bucket,
      endpoint,
      region: env("S3_REGION") ?? "auto",
      virtualHostedStyle,
    }),
    bucket,
    prefix,
    database: sanitizeSegment(requireEnv("POSTGRES_DB"), "pharmeazor"),
  };
}

function keyFor(store: RemoteStore, name: string): string {
  return name ? `${store.prefix}/${store.database}/${name}` : `${store.prefix}/${store.database}/`;
}

async function remoteText(store: RemoteStore, key: string): Promise<string | null> {
  const file = store.client.file(key);
  if (!(await file.exists())) return null;
  return file.text();
}

async function remoteJson<T>(store: RemoteStore, key: string): Promise<T | null> {
  const text = await remoteText(store, key);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Remote snapshot metadata is not valid JSON: ${key}`);
  }
}

async function putText(store: RemoteStore, key: string, text: string, type: string): Promise<void> {
  await store.client.write(key, text, { type });
}

async function putFile(store: RemoteStore, key: string, path: string, type: string): Promise<void> {
  await store.client.write(key, Bun.file(path), { type });
}

async function downloadFile(store: RemoteStore, key: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  await Bun.write(destination, store.client.file(key));
}

async function hashFile(path: string): Promise<{ sha256: string; bytes: number }> {
  const hasher = createHash("sha256");
  let bytes = 0;
  for await (const chunk of Bun.file(path).stream()) {
    hasher.update(chunk);
    bytes += chunk.byteLength;
  }
  return { sha256: hasher.digest("hex"), bytes };
}

function createDump(
  destination: string,
  options: { schemaOnly: boolean; excludedTableData: readonly string[]; database: string },
): void {
  const containerDump = `/tmp/db-sync-${Date.now().toString(36)}.dump`;
  const args = [
    "exec",
    "-T",
    POSTGRES_SERVICE,
    "pg_dump",
    "-U",
    requireEnv("POSTGRES_USER"),
    "-d",
    options.database,
    "-Fc",
    "--no-owner",
    "--no-privileges",
    "-f",
    containerDump,
  ];
  if (options.schemaOnly) args.push("--schema-only");
  if (!options.schemaOnly) {
    for (const table of options.excludedTableData) {
      args.push(`--exclude-table-data=public.${table}`);
    }
  }
  try {
    compose(args);
    compose(["cp", `${POSTGRES_SERVICE}:${containerDump}`, destination]);
  } finally {
    composeAllowFailure(["exec", "-T", POSTGRES_SERVICE, "rm", "-f", containerDump]);
  }
}

function buildManifest(
  label: string,
  summary: DatabaseSummary,
  git: GitInfo,
  dump: { key: string; bytes: number; sha256: string },
  options: { schemaOnly: boolean; excludedTableData: readonly string[] },
  content: ContentFingerprint,
): SnapshotManifest {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    kind: "postgres-snapshot",
    label,
    createdAt: new Date().toISOString(),
    createdBy: currentUser(),
    database: {
      name: summary.database,
      user: summary.user,
      serverVersion: summary.serverVersion,
      sizeBytes: summary.sizeBytes,
      tableCount: summary.tableCount,
      schemaHash: summary.schemaHash,
      extensions: summary.extensions,
    },
    git,
    counts: summary.counts,
    content,
    dump,
    options: {
      schemaOnly: options.schemaOnly,
      excludedTableData: options.schemaOnly ? [] : [...options.excludedTableData],
    },
  };
}

function validateManifest(value: unknown, key: string): SnapshotManifest {
  if (!value || typeof value !== "object") {
    throw new Error(`Snapshot metadata is empty: ${key}`);
  }
  const manifest = value as SnapshotManifest;
  if (manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION || manifest.kind !== "postgres-snapshot") {
    throw new Error(`Unsupported snapshot metadata: ${key}`);
  }
  if (!manifest.label || sanitizeSegment(manifest.label, "") !== manifest.label) {
    throw new Error(`Snapshot metadata has an unsafe label: ${key}`);
  }
  if (!manifest.database?.name || !manifest.dump?.key || !manifest.dump.sha256) {
    throw new Error(`Snapshot metadata is incomplete: ${key}`);
  }
  if (!/^[a-f0-9]{64}$/.test(manifest.dump.sha256)) {
    throw new Error(`Snapshot metadata has an invalid SHA-256 digest: ${key}`);
  }
  if (!Number.isInteger(manifest.dump.bytes) || manifest.dump.bytes <= 0) {
    throw new Error(`Snapshot metadata has an invalid dump size: ${key}`);
  }
  if (
    !Number.isInteger(manifest.database.tableCount) ||
    manifest.database.tableCount < 0 ||
    !/^[a-f0-9]{64}$/.test(manifest.database.schemaHash ?? "")
  ) {
    throw new Error(`Snapshot metadata has an invalid database summary: ${key}`);
  }
  if (!manifest.counts || typeof manifest.counts !== "object" || Array.isArray(manifest.counts)) {
    throw new Error(`Snapshot metadata has no row counts: ${key}`);
  }
  if (
    !manifest.content ||
    manifest.content.algorithm !== FINGERPRINT_ALGORITHM ||
    !/^[a-f0-9]{64}$/.test(manifest.content.hash ?? "") ||
    !manifest.content.tables ||
    typeof manifest.content.tables !== "object" ||
    Array.isArray(manifest.content.tables) ||
    Object.values(manifest.content.tables).some((value) => typeof value !== "string")
  ) {
    throw new Error(`Snapshot metadata has no valid content fingerprint: ${key}`);
  }
  if (
    !manifest.options ||
    typeof manifest.options.schemaOnly !== "boolean" ||
    !Array.isArray(manifest.options.excludedTableData)
  ) {
    throw new Error(`Snapshot metadata has invalid options: ${key}`);
  }
  if (Number.isNaN(Date.parse(manifest.createdAt))) {
    throw new Error(`Snapshot metadata has an invalid creation time: ${key}`);
  }
  return manifest;
}

function printDatabaseSummary(title: string, summary: DatabaseSummary): void {
  console.log(title);
  console.log(`  database   ${summary.database} (PostgreSQL ${summary.serverVersion})`);
  console.log(`  size       ${formatBytes(summary.sizeBytes)}`);
  console.log(`  tables     ${summary.tableCount}`);
  console.log(`  schema     ${summary.schemaHash.slice(0, 16)}`);
  console.log(`  counts     ${formatCounts(summary.counts)}`);
  console.log(`  extensions ${formatExtensions(summary.extensions)}`);
}

function printManifest(manifest: SnapshotManifest): void {
  console.log(`  label      ${manifest.label}`);
  console.log(`  createdAt  ${manifest.createdAt}`);
  console.log(`  author     ${manifest.createdBy}`);
  console.log(
    `  git        ${manifest.git.commit?.slice(0, 7) ?? "unknown"} (${manifest.git.branch ?? "detached"}${manifest.git.dirty ? ", dirty" : ""})`,
  );
  console.log(
    `  dump       ${formatBytes(manifest.dump.bytes)} (${manifest.dump.sha256.slice(0, 16)})`,
  );
  console.log(`  content    ${manifest.content.hash.slice(0, 16)} (${manifest.content.algorithm})`);
  console.log(`  counts     ${formatCounts(manifest.counts)}`);
  if (manifest.options.schemaOnly) console.log("  options    schema only");
  if (manifest.options.excludedTableData.length > 0) {
    console.log(`  excluded   ${manifest.options.excludedTableData.join(", ")}`);
  }
}

function formatCounts(counts: Record<string, number>): string {
  const entries = Object.entries(counts);
  if (entries.length === 0) return "(none)";
  return entries.map(([name, value]) => `${name}=${value}`).join(" ");
}

function formatExtensions(extensions: Record<string, string>): string {
  const entries = Object.entries(extensions);
  if (entries.length === 0) return "(none)";
  return entries.map(([name, version]) => `${name} ${version}`).join(", ");
}

function compareCounts(local: Record<string, number>, remote: Record<string, number>): string[] {
  const names = [...new Set([...Object.keys(local), ...Object.keys(remote)])].sort();
  const differences: string[] = [];
  for (const name of names) {
    const left = local[name] ?? 0;
    const right = remote[name] ?? 0;
    if (left !== right) {
      const delta = left - right;
      differences.push(
        `${name}: local ${left}, snapshot ${right} (${delta > 0 ? "+" : ""}${delta})`,
      );
    }
  }
  return differences;
}

async function push(options: Options): Promise<void> {
  assertLocalPostgresTarget();
  assertDocker();
  assertServiceRunning(POSTGRES_SERVICE);
  const store = remoteStore();
  const summary = readDatabaseSummary();
  const git = readGitInfo();
  if (options.label !== null && !sanitizeSegment(options.label, "")) {
    throw new Error("Snapshot label must contain at least one letter or digit");
  }
  const label = sanitizeSegment(
    options.label ?? snapshotLabel(new Date(), git.commit, currentUser()),
  );
  const dumpKey = keyFor(store, `${label}.dump`);
  const manifestKey = keyFor(store, `${label}.json`);
  if (!options.force && (await store.client.file(manifestKey).exists())) {
    throw new Error(`Snapshot ${label} already exists. Pass --force to replace it.`);
  }
  const excludedTableData =
    options.schemaOnly || options.includeEphemeral
      ? []
      : EPHEMERAL_TABLES.filter((table) => summary.tables.includes(table));
  const scope = { schemaOnly: options.schemaOnly, excludedTableData };
  const content = readContentFingerprint(summary.database, summary, scope);
  printDatabaseSummary("Local Postgres", summary);
  console.log(`  content    ${content.hash.slice(0, 16)} (${content.algorithm})`);
  console.log("");
  const latestKey = keyFor(store, "latest.json");
  let latest: SnapshotManifest | null = null;
  try {
    const latestValue = await remoteJson<unknown>(store, latestKey);
    if (latestValue) latest = validateManifest(latestValue, latestKey);
  } catch (cause) {
    console.warn(
      `Ignoring invalid latest.json: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  const state = await readSyncState(summary.database);
  const sync = classifySync(content.hash, latest?.content.hash ?? null, state);
  if (!options.force && latest && latest.content.hash === content.hash) {
    if (!options.dryRun) {
      await writeSyncState(summary.database, latest.label, latest.content.hash, "push");
    }
    console.log(`Local Postgres already matches ${latest.label}; nothing to push.`);
    console.log("Pass --force to upload a snapshot with the same content anyway.");
    if (options.json) {
      console.log(
        JSON.stringify(
          { ok: true, command: "push", skipped: true, latest, content, state, sync },
          null,
          2,
        ),
      );
    }
    return;
  }
  if (!options.force && sync.status === "remote-ahead") {
    throw new Error(
      "The snapshot changed since your last sync, but local Postgres did not. " +
        "Run `bun run db:sync pull` first, or pass --force to overwrite the newer team data.",
    );
  }
  if (!options.force && sync.status === "diverged") {
    throw new Error(
      "Both local Postgres and the snapshot changed since your last sync. " +
        "Pull and reconcile first, or pass --force to overwrite the snapshot.",
    );
  }
  await mkdir(INCOMING_DIR, { recursive: true });
  const dumpPath = join(INCOMING_DIR, `${label}.dump`);
  console.log(`Dumping ${summary.database} ...`);
  createDump(dumpPath, {
    schemaOnly: options.schemaOnly,
    excludedTableData,
    database: summary.database,
  });
  const hash = await hashFile(dumpPath);
  const afterSummary = readDatabaseSummary();
  const after = readContentFingerprint(afterSummary.database, afterSummary, scope);
  if (after.hash !== content.hash) {
    if (!options.keepDump) await rm(dumpPath, { force: true });
    throw new Error(
      "The database changed while it was being dumped. Retry the push against a quiet database.",
    );
  }
  const manifest = buildManifest(
    label,
    summary,
    git,
    { key: dumpKey, bytes: hash.bytes, sha256: hash.sha256 },
    scope,
    after,
  );
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  if (options.dryRun) {
    console.log("");
    console.log(`Dry run: would upload ${formatBytes(hash.bytes)} to ${store.bucket}/${dumpKey}`);
    console.log(`Would write metadata to ${store.bucket}/${manifestKey}`);
    printManifest(manifest);
    if (options.json) {
      console.log(JSON.stringify({ ok: true, dryRun: true, manifest }, null, 2));
    }
    if (options.keepDump) {
      await mkdir(MANIFEST_DIR, { recursive: true });
      await writeFile(join(MANIFEST_DIR, `${label}.json`), manifestText, "utf8");
    } else {
      await rm(dumpPath, { force: true });
    }
    return;
  }
  console.log(`Uploading ${formatBytes(hash.bytes)} to ${store.bucket}/${dumpKey} ...`);
  await putFile(store, dumpKey, dumpPath, "application/octet-stream");
  await putText(store, manifestKey, manifestText, "application/json");
  const shouldUpdateLatest =
    options.forceLatest ||
    !latest ||
    new Date(manifest.createdAt).getTime() >= new Date(latest.createdAt).getTime();
  if (shouldUpdateLatest) {
    await putText(store, latestKey, manifestText, "application/json");
    await writeSyncState(summary.database, label, manifest.content.hash, "push");
  } else {
    console.log(
      `latest.json still points at ${latest?.label ?? "an older snapshot"}; pass --force-latest to replace it.`,
    );
  }
  await mkdir(MANIFEST_DIR, { recursive: true });
  await writeFile(join(MANIFEST_DIR, `${label}.json`), manifestText, "utf8");
  if (!options.keepDump) await rm(dumpPath, { force: true });
  if (options.json) {
    console.log(JSON.stringify({ ok: true, command: "push", manifest, sync }, null, 2));
    return;
  }
  console.log("");
  console.log(`Pushed ${label} to ${store.bucket}/${store.prefix}/${store.database}/`);
  printManifest(manifest);
}

async function fetchManifest(store: RemoteStore, options: Options): Promise<SnapshotManifest> {
  const label = options.label === null ? null : sanitizeSegment(options.label, "");
  if (options.label !== null && !label) {
    throw new Error("Snapshot label must contain at least one letter or digit");
  }
  const name = label === null ? "latest.json" : `${label}.json`;
  const key = keyFor(store, name);
  const value = await remoteJson<unknown>(store, key);
  if (!value) {
    throw new Error(
      `No snapshot at ${store.bucket}/${key}. Run \`bun run db:sync push\` on the machine that has the data.`,
    );
  }
  const manifest = validateManifest(value, key);
  const snapshotPrefix = keyFor(store, "");
  if (!manifest.dump.key.startsWith(snapshotPrefix)) {
    throw new Error(`Snapshot metadata points outside ${snapshotPrefix}: ${manifest.dump.key}`);
  }
  return manifest;
}

async function downloadSnapshot(store: RemoteStore, manifest: SnapshotManifest): Promise<string> {
  await mkdir(INCOMING_DIR, { recursive: true });
  const dumpPath = join(INCOMING_DIR, `${manifest.label}.dump`);
  let existing = false;
  try {
    const info = await stat(dumpPath);
    existing =
      info.size === manifest.dump.bytes &&
      (await hashFile(dumpPath)).sha256 === manifest.dump.sha256;
  } catch {
    existing = false;
  }
  if (!existing) {
    console.log(
      `Downloading ${formatBytes(manifest.dump.bytes)} from ${store.bucket}/${manifest.dump.key} ...`,
    );
    await downloadFile(store, manifest.dump.key, dumpPath);
  } else {
    console.log(`Using cached dump ${dumpPath}`);
  }
  const hash = await hashFile(dumpPath);
  if (hash.bytes !== manifest.dump.bytes || hash.sha256 !== manifest.dump.sha256) {
    await rm(dumpPath, { force: true });
    throw new Error(
      `Downloaded dump does not match its manifest (expected ${manifest.dump.sha256}, got ${hash.sha256}).`,
    );
  }
  return dumpPath;
}

function restoreDump(dumpPath: string, manifest: SnapshotManifest | null): RestoreResult {
  const database = requireEnv("POSTGRES_DB");
  const user = requireEnv("POSTGRES_USER");
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const temporaryDatabase = `${database.slice(0, Math.max(1, 56 - suffix.length))}_sync_${suffix}`;
  const containerDump = "/tmp/db-sync-restore.dump";
  let swapStarted = false;
  console.log(`Restoring into temporary database ${temporaryDatabase} ...`);
  compose(["exec", "-T", POSTGRES_SERVICE, "createdb", "-U", user, "-O", user, temporaryDatabase]);
  try {
    compose(["cp", dumpPath, `${POSTGRES_SERVICE}:${containerDump}`]);
    compose([
      "exec",
      "-T",
      POSTGRES_SERVICE,
      "pg_restore",
      "-U",
      user,
      "-d",
      temporaryDatabase,
      "--no-owner",
      "--no-privileges",
      "--exit-on-error",
      "--single-transaction",
      containerDump,
    ]);
    compose([
      "exec",
      "-T",
      POSTGRES_SERVICE,
      "psql",
      "-U",
      user,
      "-d",
      temporaryDatabase,
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "CREATE EXTENSION IF NOT EXISTS vector; ANALYZE;",
    ]);
    const verification = readDatabaseSummary(temporaryDatabase);
    if (!verification.extensions.vector) {
      throw new Error("The restored database does not have the vector extension");
    }
    if (manifest) {
      if (verification.tableCount !== manifest.database.tableCount) {
        throw new Error(
          `Restored table count ${verification.tableCount} does not match ${manifest.database.tableCount}`,
        );
      }
      if (verification.schemaHash !== manifest.database.schemaHash) {
        throw new Error(
          "The restored schema does not match the snapshot. The source schema may have changed during the dump; push a fresh snapshot.",
        );
      }
      if (!manifest.options.schemaOnly) {
        const differences = compareCounts(verification.counts, manifest.counts);
        if (differences.length > 0) {
          console.warn(
            "Row counts differ from the snapshot (the source may have changed during the dump):",
          );
          for (const difference of differences) console.warn(`  ${difference}`);
        }
      }
    }
    console.log(
      `Restored ${verification.tableCount} tables; swapping ${temporaryDatabase} into place ...`,
    );
    swapStarted = true;
    compose([
      "exec",
      "-T",
      POSTGRES_SERVICE,
      "psql",
      "-U",
      user,
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `DROP DATABASE IF EXISTS ${quoteIdent(database)} WITH (FORCE);`,
    ]);
    compose([
      "exec",
      "-T",
      POSTGRES_SERVICE,
      "psql",
      "-U",
      user,
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `ALTER DATABASE ${quoteIdent(temporaryDatabase)} RENAME TO ${quoteIdent(database)};`,
    ]);
    return {
      tables: verification.tableCount,
      counts: verification.counts,
    };
  } catch (cause) {
    if (!swapStarted) {
      composeAllowFailure([
        "exec",
        "-T",
        POSTGRES_SERVICE,
        "dropdb",
        "-U",
        user,
        "--force",
        "--if-exists",
        temporaryDatabase,
      ]);
    } else {
      console.error(
        `The database swap did not finish. The restored data remains in ${temporaryDatabase}; the pre-pull backup can also be restored.`,
      );
    }
    throw cause;
  } finally {
    composeAllowFailure(["exec", "-T", POSTGRES_SERVICE, "rm", "-f", containerDump]);
  }
}

function rebuildGraph(dryRun = false): void {
  console.log("Rebuilding the registry graph from Postgres ...");
  const build = bunRun("retrieval:graph:build");
  if (build.stdout.trim()) console.log(build.stdout.trim());
  console.log(
    dryRun
      ? "Validating the graph without writing to Neo4j ..."
      : "Applying the graph to Neo4j ...",
  );
  const apply = bunRun("retrieval:graph:apply", dryRun ? ["--"] : ["--", "--apply"]);
  if (apply.stdout.trim()) console.log(apply.stdout.trim());
  if (dryRun) {
    console.log("Dry run: the graph artifact was built, but Neo4j was not written.");
    return;
  }
  console.log("Verifying the graph ...");
  const verify = bunRun("retrieval:graph:verify");
  if (verify.stdout.trim()) console.log(verify.stdout.trim());
}

async function backupLocalDatabase(label: string): Promise<string> {
  await mkdir(BACKUP_DIR, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const path = join(BACKUP_DIR, `${label}-${stamp}.dump`);
  console.log(`Backing up the current database to ${path} ...`);
  createDump(path, {
    schemaOnly: false,
    excludedTableData: [],
    database: requireEnv("POSTGRES_DB"),
  });
  return path;
}

async function pull(options: Options): Promise<void> {
  assertLocalPostgresTarget();
  assertDocker();
  assertServiceRunning(POSTGRES_SERVICE);
  if (!options.noGraph && !options.dryRun) assertServiceRunning(NEO4J_SERVICE);
  const store = remoteStore();
  const local = readDatabaseSummary();
  const manifest = await fetchManifest(store, options);
  const localContent = readContentFingerprint(local.database, local, {
    schemaOnly: manifest.options.schemaOnly,
    excludedTableData: manifest.options.excludedTableData,
  });
  const state = await readSyncState(local.database);
  const sync = classifySync(localContent.hash, manifest.content.hash, state);
  const contentMatches = localContent.hash === manifest.content.hash;
  const tableDrift = contentMatches ? null : compareFingerprints(localContent, manifest.content);
  console.log("");
  printDatabaseSummary("Local Postgres", local);
  console.log(`  content    ${localContent.hash.slice(0, 16)} (${localContent.algorithm})`);
  console.log(
    state
      ? `  last sync  ${state.label} (${state.direction}, ${state.syncedAt})`
      : "  last sync  none",
  );
  console.log("");
  console.log("Remote snapshot");
  printManifest(manifest);
  console.log("");
  console.log("Comparison");
  console.log(
    `  schema     ${local.schemaHash === manifest.database.schemaHash ? "match" : "differs"}`,
  );
  console.log(`  content    ${contentMatches ? "match" : "differs"}`);
  console.log(`  state      ${describeSync(sync.status)}`);
  if (tableDrift) {
    if (tableDrift.changed.length > 0) {
      const shown = tableDrift.changed.slice(0, 10).join(", ");
      console.log(
        `  changed    ${shown}${tableDrift.changed.length > 10 ? `, and ${tableDrift.changed.length - 10} more` : ""}`,
      );
    }
    if (tableDrift.localOnly.length > 0) {
      console.log(`  local only ${tableDrift.localOnly.join(", ")}`);
    }
    if (tableDrift.remoteOnly.length > 0) {
      console.log(`  snapshot   ${tableDrift.remoteOnly.join(", ")}`);
    }
  }
  console.log("");
  if (options.dryRun) {
    console.log(
      contentMatches
        ? "Dry run: Postgres already matches; the graph would still be reconciled."
        : "Dry run: would download, back up, restore Postgres, and reconcile Neo4j.",
    );
    return;
  }
  if (!contentMatches && !options.force && sync.status === "local-ahead") {
    throw new Error(
      "Local Postgres changed since the last sync, but the snapshot did not. " +
        "Push your work first, or pass --force to discard it and restore the snapshot.",
    );
  }
  if (!contentMatches && !options.force && sync.status === "diverged") {
    throw new Error(
      "Both local Postgres and the snapshot changed since the last sync. " +
        "Push and reconcile first, or pass --force to discard the local changes.",
    );
  }
  if (contentMatches && !options.force) {
    console.log(`Postgres already matches ${manifest.label}; skipping the restore.`);
    await writeSyncState(local.database, manifest.label, manifest.content.hash, "pull");
    if (options.noGraph) {
      console.log("Skipped the Neo4j rebuild (--no-graph); the graph may be stale.");
    } else if (!options.yes) {
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              command: "pull",
              applied: false,
              skipped: true,
              contentMatches: true,
              manifest,
              localContent,
            },
            null,
            2,
          ),
        );
      } else {
        console.log("Pass --yes to reconcile Neo4j against the snapshot.");
      }
      return;
    } else {
      rebuildGraph();
    }
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            command: "pull",
            skipped: true,
            contentMatches: true,
            manifest,
            localContent,
          },
          null,
          2,
        ),
      );
      return;
    }
    console.log("");
    console.log("Database sync complete.");
    return;
  }
  if (!options.yes) {
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            command: "pull",
            applied: false,
            contentMatches: false,
            manifest,
            localContent,
            tableDrift,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        "This will replace the local database with the snapshot above. Pass --yes to continue.",
      );
    }
    return;
  }
  const dumpPath = await downloadSnapshot(store, manifest);
  let backupPath: string | null = null;
  if (!options.noBackup) {
    backupPath = await backupLocalDatabase(sanitizeSegment(manifest.label));
  }
  const restored = restoreDump(dumpPath, manifest);
  console.log("");
  console.log(`Restored ${restored.tables} tables into ${requireEnv("POSTGRES_DB")}.`);
  const restoredSummary = readDatabaseSummary();
  const restoredContent = readContentFingerprint(restoredSummary.database, restoredSummary, {
    schemaOnly: manifest.options.schemaOnly,
    excludedTableData: manifest.options.excludedTableData,
  });
  if (restoredContent.hash !== manifest.content.hash) {
    throw new Error(
      `The restored database does not match the snapshot fingerprint (expected ${manifest.content.hash}, got ${restoredContent.hash}).` +
        (backupPath ? ` The previous database is at ${backupPath}.` : ""),
    );
  }
  console.log(`Content    ${restoredContent.hash.slice(0, 16)} (verified)`);
  await writeSyncState(restoredSummary.database, manifest.label, manifest.content.hash, "pull");
  if (backupPath) console.log(`Previous database saved at ${backupPath}`);
  if (!options.noGraph) {
    rebuildGraph();
  } else {
    console.log("Skipped the Neo4j rebuild (--no-graph). The graph may be stale.");
  }
  if (!options.keepDump) await rm(dumpPath, { force: true });
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          command: "pull",
          manifest,
          restored,
          restoredContent,
          backupPath,
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log("");
  console.log("Database sync complete.");
  console.log("Restart the dev server so it reconnects to the restored database.");
  console.log("Next: bun run db:verify && bun run dev");
}

async function readLocalGraphManifest(): Promise<{
  buildId?: string;
  generatedAt?: string;
  counts?: Record<string, number>;
} | null> {
  const path = join(ROOT, "tooling/cleaning-lab/output/registry-graph/manifest.json");
  try {
    return JSON.parse(await readFile(path, "utf8")) as {
      buildId?: string;
      generatedAt?: string;
      counts?: Record<string, number>;
    };
  } catch {
    return null;
  }
}

async function status(options: Options): Promise<void> {
  assertLocalPostgresTarget();
  assertDocker();
  assertServiceRunning(POSTGRES_SERVICE);
  const local = readDatabaseSummary();
  const graph = await readLocalGraphManifest();
  let remote: SnapshotManifest | null = null;
  let remoteError: string | null = null;
  try {
    const store = remoteStore();
    const value = await remoteJson<unknown>(store, keyFor(store, "latest.json"));
    if (value) remote = validateManifest(value, "latest.json");
  } catch (cause) {
    remoteError = cause instanceof Error ? cause.message : String(cause);
  }
  const scope = remote
    ? {
        schemaOnly: remote.options.schemaOnly,
        excludedTableData: remote.options.excludedTableData,
      }
    : {
        schemaOnly: false,
        excludedTableData: EPHEMERAL_TABLES.filter((table) => local.tables.includes(table)),
      };
  const localContent = readContentFingerprint(local.database, local, scope);
  const state = await readSyncState(local.database);
  const sync = classifySync(localContent.hash, remote?.content.hash ?? null, state);
  const contentMatches = remote ? localContent.hash === remote.content.hash : null;
  const tableDrift =
    remote && contentMatches === false ? compareFingerprints(localContent, remote.content) : null;
  const git = readGitInfo();
  const drift = remote
    ? {
        schema: local.schemaHash === remote.database.schemaHash ? "match" : "differs",
        content: contentMatches ? "match" : "differs",
        sync: sync.status,
        counts: compareCounts(local.counts, remote.counts),
        tables: tableDrift,
        git: remote.git.commit
          ? git.commit === remote.git.commit
            ? "match"
            : "differs"
          : "unknown",
      }
    : null;
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          command: "status",
          local,
          localContent,
          graph,
          state,
          sync,
          remote,
          remoteError,
          drift,
        },
        null,
        2,
      ),
    );
    return;
  }
  printDatabaseSummary("Local Postgres", local);
  console.log(`  content    ${localContent.hash.slice(0, 16)} (${localContent.algorithm})`);
  console.log(
    `  graph      ${graph?.buildId ? `${graph.buildId.slice(0, 16)} (${graph.generatedAt ?? "unknown"})` : "no local artifact"}`,
  );
  console.log(
    state
      ? `  last sync  ${state.label} (${state.direction}, ${state.syncedAt})`
      : "  last sync  none",
  );
  console.log("");
  if (remote) {
    console.log("Remote latest");
    printManifest(remote);
    console.log("");
    console.log("Drift");
    console.log(`  schema     ${drift?.schema}`);
    console.log(`  content    ${drift?.content}`);
    console.log(`  state      ${describeSync(sync.status)}`);
    console.log(`  git        ${drift?.git}`);
    if (drift && drift.counts.length > 0) {
      for (const difference of drift.counts) console.log(`  counts     ${difference}`);
    } else {
      console.log("  counts     match");
    }
    if (drift?.tables) {
      if (drift.tables.changed.length > 0) {
        const shown = drift.tables.changed.slice(0, 10).join(", ");
        console.log(
          `  changed    ${shown}${drift.tables.changed.length > 10 ? `, and ${drift.tables.changed.length - 10} more` : ""}`,
        );
      }
      if (drift.tables.localOnly.length > 0) {
        console.log(`  local only ${drift.tables.localOnly.join(", ")}`);
      }
      if (drift.tables.remoteOnly.length > 0) {
        console.log(`  snapshot   ${drift.tables.remoteOnly.join(", ")}`);
      }
    }
    if (contentMatches) {
      console.log("");
      console.log("Local Postgres matches the snapshot. `db:sync pull --yes` reconciles Neo4j.");
    }
  } else {
    console.log("Remote latest");
    console.log(`  unavailable ${remoteError ?? "no snapshot has been pushed yet"}`);
  }
}

async function list(options: Options): Promise<void> {
  const store = remoteStore();
  const response = await store.client.list({ prefix: keyFor(store, "") });
  const keys = (response.contents ?? [])
    .map((item) => item.key)
    .filter((key) => key.endsWith(".json") && !key.endsWith("/latest.json"));
  const manifests: SnapshotManifest[] = [];
  for (const key of keys.slice(0, 200)) {
    try {
      const value = await remoteJson<unknown>(store, key);
      if (value) manifests.push(validateManifest(value, key));
    } catch {
      // Ignore unrelated or malformed JSON objects under the prefix.
    }
  }
  manifests.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  if (options.json) {
    console.log(JSON.stringify({ ok: true, command: "list", snapshots: manifests }, null, 2));
    return;
  }
  if (manifests.length === 0) {
    console.log(`No snapshots under ${store.bucket}/${store.prefix}/${store.database}/`);
    return;
  }
  console.log(`Snapshots in ${store.bucket}/${store.prefix}/${store.database}/`);
  for (const manifest of manifests) {
    console.log(
      `  ${manifest.label}  ${manifest.createdAt}  ${manifest.createdBy}  ${formatBytes(manifest.dump.bytes)}  ${manifest.git.commit?.slice(0, 7) ?? "unknown"}`,
    );
  }
}

async function prune(options: Options): Promise<void> {
  const store = remoteStore();
  const response = await store.client.list({ prefix: keyFor(store, "") });
  const keys = (response.contents ?? [])
    .map((item) => item.key)
    .filter((key) => key.endsWith(".json") && !key.endsWith("/latest.json"));
  const manifests: SnapshotManifest[] = [];
  for (const key of keys) {
    try {
      const value = await remoteJson<unknown>(store, key);
      if (value) manifests.push(validateManifest(value, key));
    } catch {
      // Ignore unrelated or malformed JSON objects under the prefix.
    }
  }
  manifests.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const latest = await remoteJson<unknown>(store, keyFor(store, "latest.json"));
  const latestLabel =
    latest && typeof latest === "object" && "label" in latest
      ? String((latest as { label?: unknown }).label ?? "")
      : "";
  const keep = new Set(manifests.slice(0, options.keep).map((manifest) => manifest.label));
  if (latestLabel) keep.add(latestLabel);
  const remove = manifests.filter((manifest) => !keep.has(manifest.label));
  if (remove.length === 0) {
    console.log("Nothing to prune.");
    return;
  }
  for (const manifest of remove) {
    const dumpKey = keyFor(store, `${manifest.label}.dump`);
    const manifestKey = keyFor(store, `${manifest.label}.json`);
    if (options.dryRun || !options.yes) {
      console.log(`would delete ${dumpKey}`);
      console.log(`would delete ${manifestKey}`);
      continue;
    }
    await store.client.delete(dumpKey);
    await store.client.delete(manifestKey);
    console.log(`deleted ${manifest.label}`);
  }
  if (options.dryRun || !options.yes) {
    console.log("Pass --yes to delete the snapshots listed above.");
  }
}

async function restoreFromFile(options: Options): Promise<void> {
  assertLocalPostgresTarget();
  assertDocker();
  assertServiceRunning(POSTGRES_SERVICE);
  if (!options.noGraph && !options.dryRun) assertServiceRunning(NEO4J_SERVICE);
  if (!options.file) throw new Error("--file is required");
  const dumpPath = resolve(ROOT, options.file);
  if (!existsSync(dumpPath)) throw new Error(`Dump not found: ${dumpPath}`);
  let manifest: SnapshotManifest | null = null;
  if (options.manifest) {
    const manifestPath = resolve(ROOT, options.manifest);
    manifest = validateManifest(
      JSON.parse(await readFile(manifestPath, "utf8")) as unknown,
      manifestPath,
    );
  }
  const local = readDatabaseSummary();
  printDatabaseSummary("Local Postgres", local);
  console.log("");
  console.log(`Restore source ${dumpPath}`);
  if (options.dryRun) {
    console.log("Dry run: no restore or graph write was performed.");
    return;
  }
  if (!options.yes) {
    console.log("This will replace the local database. Pass --yes to continue.");
    return;
  }
  const backupPath = options.noBackup
    ? null
    : await backupLocalDatabase(`offline-${Date.now().toString(36)}`);
  const restored = restoreDump(dumpPath, manifest);
  let restoredContent: ContentFingerprint | null = null;
  if (manifest) {
    const restoredSummary = readDatabaseSummary();
    restoredContent = readContentFingerprint(restoredSummary.database, restoredSummary, {
      schemaOnly: manifest.options.schemaOnly,
      excludedTableData: manifest.options.excludedTableData,
    });
    if (restoredContent.hash !== manifest.content.hash) {
      throw new Error(
        `The restored database does not match the manifest fingerprint (expected ${manifest.content.hash}, got ${restoredContent.hash}).` +
          (backupPath ? ` The previous database is at ${backupPath}.` : ""),
      );
    }
    console.log(`Content    ${restoredContent.hash.slice(0, 16)} (verified)`);
  }
  if (backupPath) console.log(`Previous database saved at ${backupPath}`);
  if (!options.noGraph) rebuildGraph();
  if (options.json) {
    console.log(
      JSON.stringify(
        { ok: true, command: "restore", restored, restoredContent, backupPath },
        null,
        2,
      ),
    );
    return;
  }
  console.log("Restore complete.");
}

function parseArgs(argv: readonly string[]): Options {
  let command: Command = "status";
  let label: string | null = null;
  let file: string | null = null;
  let manifest: string | null = null;
  let yes = false;
  let dryRun = false;
  let json = false;
  let noGraph = false;
  let noBackup = false;
  let keepDump = false;
  let schemaOnly = false;
  let includeEphemeral = false;
  let force = false;
  let forceLatest = false;
  let keep = DEFAULT_KEEP;
  const commands = new Set<Command>([
    "status",
    "push",
    "pull",
    "list",
    "graph",
    "restore",
    "prune",
    "help",
  ]);
  const args = [...argv];
  const first = args[0];
  if (first && commands.has(first as Command)) {
    command = first as Command;
    args.shift();
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    const value = (name: string): string => {
      const inline = arg.startsWith(`${name}=`) ? arg.slice(name.length + 1) : null;
      if (inline !== null) return inline;
      const next = args[index + 1];
      if (next === undefined) throw new Error(`${name} requires a value`);
      index += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") command = "help";
    else if (arg === "--yes") yes = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--json") json = true;
    else if (arg === "--no-graph") noGraph = true;
    else if (arg === "--no-backup") noBackup = true;
    else if (arg === "--keep-dump") keepDump = true;
    else if (arg === "--schema-only") schemaOnly = true;
    else if (arg === "--include-ephemeral") includeEphemeral = true;
    else if (arg === "--force") force = true;
    else if (arg === "--force-latest") forceLatest = true;
    else if (arg === "--label" || arg.startsWith("--label=")) label = value("--label");
    else if (arg === "--file" || arg.startsWith("--file=")) file = value("--file");
    else if (arg === "--manifest" || arg.startsWith("--manifest=")) {
      manifest = value("--manifest");
    } else if (arg === "--keep" || arg.startsWith("--keep=")) {
      const parsed = Number.parseInt(value("--keep"), 10);
      if (!Number.isInteger(parsed) || parsed < 1)
        throw new Error("--keep must be a positive integer");
      keep = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return {
    command,
    label,
    file,
    manifest,
    yes,
    dryRun,
    json,
    noGraph,
    noBackup,
    keepDump,
    schemaOnly,
    includeEphemeral,
    force,
    forceLatest,
    keep,
  };
}

function usage(): string {
  return `Share the local Postgres database with the team through the private R2 bucket.

Usage: bun run db:sync <command> [options]

Commands:
  status                  compare local Postgres and the graph with the latest snapshot
  push                    dump local Postgres and upload it (skipped when unchanged)
  pull                    sync Postgres and Neo4j with the latest snapshot
  list                    list remote snapshots
  graph                   rebuild Neo4j from the local Postgres
  restore                 restore a local dump file
  prune                   delete old remote snapshots
  help                    show this text

Options:
  --label NAME            snapshot name (default: timestamp-sha-user)
  --file PATH             local dump for \`restore\`
  --manifest PATH         snapshot metadata for \`restore\`
  --yes                   confirm a restore or graph reconciliation
  --dry-run               print the plan without writing or deleting
  --json                  machine-readable output
  --no-graph              skip the Neo4j reconciliation (the graph may go stale)
  --no-backup             skip the pre-pull local backup (not recommended)
  --keep-dump             keep the local dump (and dry-run manifest) after success
  --schema-only           dump the schema without data
  --include-ephemeral     include sessions, verifications and rate limits
  --force                 replace a label, push unchanged data, or restore anyway
  --force-latest          make this snapshot the latest even if it is older
  --keep N                snapshots to keep with \`prune\` (default: ${DEFAULT_KEEP})

Change detection:
  Every snapshot records a logical content fingerprint. \`pull\` skips the
  Postgres restore when the local database already matches, but still
  reconciles Neo4j. Volume bytes are never hashed: a live volume always
  changes, and the graph is rebuilt from Postgres instead of copied.
  The last synced fingerprint is kept in .db-sync/state.json so the tool can
  tell local edits from team updates; pull refuses to discard unpushed work
  unless --force is passed.

Examples:
  bun run db:sync status
  bun run db:sync push --label registry-2026-12-04
  bun run db:sync pull --yes
  bun run db:sync restore --file .db-sync/backups/backup.dump --yes
  bun run db:sync prune --keep 5 --dry-run`;
}

async function main(): Promise<void> {
  loadEnvironment();
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "help") {
    console.log(usage());
    return;
  }
  switch (options.command) {
    case "status":
      await status(options);
      break;
    case "push":
      await push(options);
      break;
    case "pull":
      await pull(options);
      break;
    case "list":
      await list(options);
      break;
    case "graph":
      assertDocker();
      assertServiceRunning(POSTGRES_SERVICE);
      if (!options.dryRun) assertServiceRunning(NEO4J_SERVICE);
      rebuildGraph(options.dryRun);
      break;
    case "restore":
      await restoreFromFile(options);
      break;
    case "prune":
      await prune(options);
      break;
  }
}

if (import.meta.main) {
  main().catch((cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (process.argv.includes("--json")) {
      console.error(JSON.stringify({ ok: false, error: message }));
    } else {
      console.error(`db:sync: ${message}`);
    }
    process.exitCode = 1;
  });
}

export {
  compareCounts,
  formatBytes,
  normalizeEndpoint,
  parseDotenv,
  parseArgs,
  quoteIdent,
  sanitizeSegment,
  snapshotLabel,
};
