/// <reference types="bun-types" />
/**
 * Production backup sets in the existing R2 bucket (docs/BACKUP.md).
 *
 * PostgreSQL point-in-time recovery is owned by pgBackRest inside the
 * production Postgres container (docker/backup/run-backup.sh drives it).
 * This tool owns the other components of a backup set and the manifest that
 * ties them to one restore point:
 *
 *   - logical:   weekly `pg_dump -Fc` export, age-encrypted before upload.
 *                The cross-major-version escape hatch for physical PITR.
 *   - eve:       Eve workflow volume snapshot (tar.gz), age-encrypted. The
 *                actual agent transcripts live there, outside PostgreSQL.
 *   - graph:     Neo4j candidate import artifacts + approval inputs,
 *                age-encrypted. The registry projection itself is rebuilt
 *                from PostgreSQL; only the candidate layer needs archiving.
 *   - manifests: one JSON per set under <prefix>/manifests/, written last,
 *                plus a latest.json pointer (informational only).
 *
 * Encryption happens before upload (age public key on the host, private key
 * only with the operator). pgBackRest encrypts its own repository. Objects
 * are immutable: keys carry a unique label and uploads refuse to overwrite.
 *
 *   bun run db:backup put --kind logical --file logical.dump.age --label 20261213T0330Z-ab12cd34
 *   bun run db:backup set --trigger weekly --pitr-info pitr-info.json --logical logical.json --eve eve.json
 *   bun run db:backup list
 *   bun run db:backup graph-artifacts --dir tooling/cleaning-lab/output/graph-population --run-id gimp_20261205
 *   bun run db:backup verify-logical --set latest
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { S3Client } from "bun";
import { formatBytes, normalizeEndpoint, parseDotenv, sanitizeSegment } from "./db-sync.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SET_SCHEMA_VERSION = 1;
const DEFAULT_PREFIX = "prod";
const DEFAULT_POSTGRES_IMAGE = "pharmeazor/postgres-pgbackrest:18.7-0.8.7-pgbr2.60.1";

type Command = "put" | "set" | "list" | "graph-artifacts" | "verify-logical" | "help";
type ComponentKind = "logical" | "eve" | "graph";
type Trigger = "schedule" | "predeploy" | "manual" | "weekly";

interface Options {
  readonly command: Command;
  readonly kind: ComponentKind | null;
  readonly file: string | null;
  readonly dir: string | null;
  readonly label: string | null;
  readonly runId: string | null;
  readonly setId: string | null;
  readonly pitrInfo: string | null;
  readonly logicalMeta: string | null;
  readonly eveMeta: string | null;
  readonly graphMeta: string | null;
  readonly neo4jState: string | null;
  readonly trigger: Trigger;
  readonly envFile: string | null;
  readonly dryRun: boolean;
  readonly json: boolean;
  readonly force: boolean;
  readonly keepScratch: boolean;
  readonly port: number;
}

interface ObjectMeta {
  readonly kind: string;
  readonly key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly label?: string;
  readonly runId?: string;
}

interface PitrSummary {
  readonly stanza: string;
  readonly latestLabel: string | null;
  readonly latestStop: string | null;
  readonly backupCount: number;
}

interface BackupSetManifest {
  readonly schemaVersion: number;
  readonly kind: "prod-backup-set";
  readonly id: string;
  readonly createdAt: string;
  readonly trigger: Trigger;
  readonly appImage: string | null;
  readonly pitr: PitrSummary | null;
  readonly logical: ObjectMeta | null;
  readonly eve: ObjectMeta | null;
  readonly graphArtifacts: ObjectMeta | null;
  readonly neo4jState: {
    readonly buildId: string | null;
    readonly counts: Record<string, number> | null;
  } | null;
}

interface RemoteStore {
  readonly client: S3Client;
  readonly bucket: string;
  readonly prefix: string;
}

function loadEnvironment(envFile: string | null): void {
  const candidates = envFile
    ? [resolve(ROOT, envFile)]
    : [join(ROOT, ".env.production"), join(ROOT, ".env.local")];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) return;
  const values = parseDotenv(readFileSync(path, "utf8"));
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
  if (!value) {
    throw new Error(
      `${name} is not configured. Backup credentials: BACKUP_S3_ACCESS_KEY_ID / ` +
        `BACKUP_S3_SECRET_ACCESS_KEY (falls back to S3_*), bucket BACKUP_BUCKET ` +
        `(falls back to STORAGE_BUCKET). See docs/BACKUP.md.`,
    );
  }
  return value;
}

function remoteStore(): RemoteStore {
  const bucket = env("BACKUP_BUCKET") ?? requireEnv("STORAGE_BUCKET");
  const rawEndpoint = requireEnv("S3_ENDPOINT");
  let endpoint: string;
  let virtualHostedStyle = false;
  if (rawEndpoint.startsWith("http://")) {
    // Local rehearsal only (e.g. MinIO). Production R2 is always HTTPS; the
    // escape hatch is explicit so a misconfigured endpoint cannot silently
    // send credentials over plaintext.
    if (env("BACKUP_ALLOW_INSECURE_ENDPOINT") !== "1") {
      throw new Error(
        "S3_ENDPOINT must use HTTPS (set BACKUP_ALLOW_INSECURE_ENDPOINT=1 only for local rehearsals)",
      );
    }
    console.error(
      "WARNING: BACKUP_ALLOW_INSECURE_ENDPOINT=1; backup traffic is NOT encrypted in transit",
    );
    endpoint = rawEndpoint.replace(/\/+$/, "");
  } else {
    ({ endpoint, virtualHostedStyle } = normalizeEndpoint(rawEndpoint, bucket));
  }
  const prefix = (env("BACKUP_PREFIX") ?? DEFAULT_PREFIX)
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
  if (!prefix || prefix.split("/").some((part) => part === ".." || part === "")) {
    throw new Error("BACKUP_PREFIX must be a safe object-key prefix");
  }
  return {
    client: new S3Client({
      accessKeyId: env("BACKUP_S3_ACCESS_KEY_ID") ?? requireEnv("S3_ACCESS_KEY_ID"),
      secretAccessKey: env("BACKUP_S3_SECRET_ACCESS_KEY") ?? requireEnv("S3_SECRET_ACCESS_KEY"),
      bucket,
      endpoint,
      region: env("S3_REGION") ?? "auto",
      virtualHostedStyle,
    }),
    bucket,
    prefix,
  };
}

function keyFor(store: RemoteStore, name: string): string {
  return name ? `${store.prefix}/${name}` : `${store.prefix}/`;
}

function setId(now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return sanitizeSegment(`${stamp}-${randomUUID().slice(0, 8)}`, stamp);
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

async function putObject(
  store: RemoteStore,
  key: string,
  path: string,
  type: string,
  options: { readonly dryRun: boolean; readonly force: boolean },
): Promise<ObjectMeta> {
  const hash = await hashFile(path);
  if (!options.dryRun && !options.force && (await store.client.file(key).exists())) {
    throw new Error(
      `Object ${store.bucket}/${key} already exists. Backup keys are immutable; pass --force to replace.`,
    );
  }
  if (!options.dryRun) {
    await store.client.write(key, Bun.file(path), { type });
    const head = await store.client.file(key).stat();
    if (head && typeof head.size === "number" && head.size !== hash.bytes) {
      throw new Error(
        `Uploaded size mismatch for ${key}: expected ${hash.bytes}, got ${head.size}`,
      );
    }
  }
  return { kind: "", key, sha256: hash.sha256, bytes: hash.bytes };
}

async function putComponent(options: Options): Promise<void> {
  if (!options.kind || options.kind === "graph") {
    throw new Error(
      "put requires --kind logical|eve (use graph-artifacts for the graph component)",
    );
  }
  if (!options.file) throw new Error("put requires --file PATH");
  const label = sanitizeSegment(options.label ?? setId(), "");
  if (!label) throw new Error("put requires a usable --label");
  const store = remoteStore();
  const path = resolve(ROOT, options.file);
  const key =
    options.kind === "logical"
      ? keyFor(store, `logical/${label}.dump.age`)
      : keyFor(store, `eve/${label}.tar.gz.age`);
  const meta = await putObject(store, key, path, "application/octet-stream", options);
  const result: ObjectMeta = { ...meta, kind: options.kind, label };
  console.log(JSON.stringify(result, null, 2));
  if (!options.dryRun) {
    console.error(
      `Uploaded ${options.kind} ${formatBytes(result.bytes)} to ${store.bucket}/${key}`,
    );
  }
}

interface PitrInfoBackup {
  readonly label?: string;
  readonly type?: string;
  readonly timestamp?: { readonly start?: string | number; readonly stop?: string | number };
}

function parsePitrInfo(text: string): PitrSummary {
  const parsed = JSON.parse(text) as unknown;
  const stanza = (Array.isArray(parsed) ? parsed[0] : parsed) as
    | {
        name?: string;
        backup?: PitrInfoBackup[] | { current?: PitrInfoBackup[]; total?: number };
      }
    | undefined;
  // pgBackRest 2.60 emits `backup` as an array of backup objects; older
  // shapes used {current: [...], total: N}. Accept both.
  const backups = Array.isArray(stanza?.backup) ? stanza.backup : (stanza?.backup?.current ?? []);
  let latest: PitrInfoBackup | null = null;
  let latestStopMs = -1;
  for (const backup of backups) {
    const stop = backup.timestamp?.stop;
    const ms = typeof stop === "number" ? stop * 1000 : Date.parse(String(stop ?? ""));
    if (Number.isFinite(ms) && ms > latestStopMs) {
      latestStopMs = ms;
      latest = backup;
    }
  }
  const latestStop = latest?.timestamp?.stop;
  return {
    stanza: stanza?.name ?? "pharmeazor",
    latestLabel: latest?.label ?? null,
    latestStop:
      latestStop === undefined || latestStop === null
        ? null
        : typeof latestStop === "number"
          ? new Date(latestStop * 1000).toISOString()
          : String(latestStop),
    backupCount: Array.isArray(stanza?.backup)
      ? stanza.backup.length
      : (stanza?.backup?.total ?? backups.length),
  };
}

async function readMetaFile(path: string | null): Promise<ObjectMeta | null> {
  if (!path || path === "-") return null;
  const value = JSON.parse(await readFile(resolve(ROOT, path), "utf8")) as ObjectMeta;
  if (!value.key || !/^[a-f0-9]{64}$/.test(value.sha256 ?? "") || !Number.isInteger(value.bytes)) {
    throw new Error(`Invalid component metadata: ${path}`);
  }
  return value;
}

function validateManifest(value: unknown, key: string): BackupSetManifest {
  if (!value || typeof value !== "object") throw new Error(`Backup-set manifest is empty: ${key}`);
  const manifest = value as BackupSetManifest;
  if (manifest.schemaVersion !== SET_SCHEMA_VERSION || manifest.kind !== "prod-backup-set") {
    throw new Error(`Unsupported backup-set manifest: ${key}`);
  }
  if (!manifest.id || sanitizeSegment(manifest.id, "") !== manifest.id) {
    throw new Error(`Backup-set manifest has an unsafe id: ${key}`);
  }
  return manifest;
}

async function buildSet(options: Options): Promise<void> {
  const store = remoteStore();
  let pitr: PitrSummary | null = null;
  if (options.pitrInfo) {
    pitr = parsePitrInfo(await readFile(resolve(ROOT, options.pitrInfo), "utf8"));
  }
  const logical = await readMetaFile(options.logicalMeta);
  const eve = await readMetaFile(options.eveMeta);
  const graphArtifacts = await readMetaFile(options.graphMeta);
  let neo4jState: BackupSetManifest["neo4jState"] = null;
  if (options.neo4jState) {
    const parsed = JSON.parse(await readFile(resolve(ROOT, options.neo4jState), "utf8")) as {
      buildId?: string | null;
      counts?: Record<string, number> | null;
    };
    neo4jState = { buildId: parsed.buildId ?? null, counts: parsed.counts ?? null };
  }
  const manifest: BackupSetManifest = {
    schemaVersion: SET_SCHEMA_VERSION,
    kind: "prod-backup-set",
    id: setId(),
    createdAt: new Date().toISOString(),
    trigger: options.trigger,
    appImage: env("APP_IMAGE") ?? null,
    pitr,
    logical,
    eve,
    graphArtifacts,
    neo4jState,
  };
  console.log(JSON.stringify(manifest, null, 2));
  if (options.dryRun) return;
  const manifestKey = keyFor(store, `manifests/${manifest.id}.json`);
  if (!options.force && (await store.client.file(manifestKey).exists())) {
    throw new Error(`Manifest ${manifestKey} already exists`);
  }
  await store.client.write(manifestKey, `${JSON.stringify(manifest, null, 2)}\n`, {
    type: "application/json",
  });
  await store.client.write(
    keyFor(store, "manifests/latest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    {
      type: "application/json",
    },
  );
  console.error(`Wrote backup set ${manifest.id} to ${store.bucket}/${manifestKey}`);
}

async function fetchManifest(store: RemoteStore, setIdValue: string): Promise<BackupSetManifest> {
  const name =
    setIdValue === "latest"
      ? "manifests/latest.json"
      : `manifests/${sanitizeSegment(setIdValue, "")}.json`;
  const key = keyFor(store, name);
  const file = store.client.file(key);
  if (!(await file.exists())) {
    throw new Error(`No backup set at ${store.bucket}/${key}. Run list to see available sets.`);
  }
  return validateManifest(JSON.parse(await file.text()) as unknown, key);
}

async function listSets(options: Options): Promise<void> {
  const store = remoteStore();
  const response = await store.client.list({ prefix: keyFor(store, "manifests/") });
  const keys = (response.contents ?? [])
    .map((item) => item.key)
    .filter((key) => key.endsWith(".json") && !key.endsWith("/latest.json"));
  const sets: BackupSetManifest[] = [];
  for (const key of keys.slice(0, 200)) {
    try {
      const text = await store.client.file(key).text();
      sets.push(validateManifest(JSON.parse(text) as unknown, key));
    } catch {
      // Ignore malformed objects under the prefix.
    }
  }
  sets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (options.json) {
    console.log(JSON.stringify({ ok: true, sets }, null, 2));
    return;
  }
  if (sets.length === 0) {
    console.log(`No backup sets under ${store.bucket}/${store.prefix}/`);
    return;
  }
  for (const set of sets) {
    const parts = [
      set.pitr ? `pitr=${set.pitr.latestLabel ?? "?"}` : "pitr=-",
      set.logical ? `logical=${formatBytes(set.logical.bytes)}` : "logical=-",
      set.eve ? `eve=${formatBytes(set.eve.bytes)}` : "eve=-",
      set.graphArtifacts ? `graph=${set.graphArtifacts.runId ?? "?"}` : "graph=-",
    ];
    console.log(`${set.id}  ${set.createdAt}  ${set.trigger}  ${parts.join("  ")}`);
  }
}

function runChecked(command: string, args: readonly string[], label: string): void {
  const result = spawnSync(command, [...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error)
    throw new Error(`${label} could not start (${command}): ${result.error.message}`);
  if (result.status !== 0) {
    const detail = [result.stderr?.trim(), result.stdout?.trim()].filter(Boolean).join("\n");
    throw new Error(`${label} failed (exit ${result.status})${detail ? `:\n${detail}` : ""}`);
  }
}

/**
 * Stream a file through age (stdin -> stdout). Streaming is load-bearing:
 * BACKUP_AGE_BIN may wrap age in a container, where host file paths do not
 * exist; stdin/stdout work identically for a local binary and a container.
 */
async function ageStream(
  args: readonly string[],
  inputPath: string,
  outputPath: string,
  label: string,
): Promise<void> {
  const [cmd, cmdArgs] = ageCommand(args);
  const child = spawn(cmd, cmdArgs, { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
  const stderrChunks: Buffer[] = [];
  child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
  const input = createReadStream(inputPath);
  const output = createWriteStream(outputPath);
  child.stdin?.on("error", () => {
    // A failed child (bad recipient/key) closes stdin with EPIPE; the exit
    // code + stderr path below reports the real error.
  });
  input.on("error", () => child.kill());
  input.pipe(child.stdin as NodeJS.WritableStream);
  child.stdout?.pipe(output);
  const finished = new Promise<void>((resolvePromise, rejectPromise) => {
    output.once("finish", resolvePromise);
    output.once("error", rejectPromise);
    child.once("error", (error) => {
      input.destroy();
      output.destroy();
      rejectPromise(error);
    });
  });
  const closed = new Promise<number>((resolvePromise, rejectPromise) => {
    child.once("error", rejectPromise);
    child.once("close", (code) => resolvePromise(code ?? 1));
  });
  const [exitCode] = await Promise.all([
    closed,
    finished.catch(() => {
      // The exit-code path below reports the real failure with age's stderr.
    }),
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `${label} failed: ${Buffer.concat(stderrChunks).toString("utf8").trim().slice(0, 2000)}`,
    );
  }
}

function ageCommand(args: readonly string[]): [string, string[]] {
  // BACKUP_AGE_BIN may carry arguments, e.g. a docker-wrapped age from the
  // pinned Postgres image on machines without a local age install:
  // BACKUP_AGE_BIN="docker run --rm -i -v /path/to/keys:/keys:ro <image> age"
  const parts = (env("BACKUP_AGE_BIN") ?? "age").split(/\s+/).filter(Boolean);
  return [parts[0] ?? "age", [...parts.slice(1), ...args]];
}

async function graphArtifacts(options: Options): Promise<void> {
  if (!options.dir) throw new Error("graph-artifacts requires --dir PATH");
  const runId = sanitizeSegment(options.runId ?? "", "");
  if (!runId) throw new Error("graph-artifacts requires a usable --run-id");
  const dir = resolve(ROOT, options.dir);
  if (!existsSync(dir)) throw new Error(`Artifact directory not found: ${dir}`);
  const recipient = env("BACKUP_AGE_RECIPIENT");
  if (!options.dryRun && !recipient?.startsWith("age1")) {
    throw new Error(
      "BACKUP_AGE_RECIPIENT must be an age public key (age1...). See docs/BACKUP.md.",
    );
  }
  const store = remoteStore();
  const key = keyFor(store, `graph-artifacts/${runId}.tar.gz.age`);
  const workDir = join(tmpdir(), `pharmeazor-graph-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  const tarPath = join(workDir, "artifacts.tar.gz");
  const agePath = join(workDir, "artifacts.tar.gz.age");
  try {
    runChecked(
      "tar",
      ["-czf", tarPath, "-C", dirname(dir), dir.split(/[\\/]/).pop() ?? "."],
      "tar",
    );
    if (options.dryRun) {
      const hash = await hashFile(tarPath);
      console.log(
        JSON.stringify(
          { kind: "graph", runId, key, sha256: hash.sha256, bytes: hash.bytes, dryRun: true },
          null,
          2,
        ),
      );
      return;
    }
    await ageStream(["-e", "-r", recipient as string], tarPath, agePath, "age encrypt");
    const meta = await putObject(store, key, agePath, "application/octet-stream", options);
    console.log(JSON.stringify({ ...meta, kind: "graph", runId }, null, 2));
    console.error(
      `Uploaded graph artifacts ${runId} (${formatBytes(meta.bytes)}) to ${store.bucket}/${key}`,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

function dockerRun(args: readonly string[], label: string): string {
  const result = spawnSync("docker", [...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${label}: docker could not start: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = [result.stderr?.trim(), result.stdout?.trim()].filter(Boolean).join("\n");
    throw new Error(
      `${label} failed (exit ${result.status})${detail ? `:\n${detail.slice(0, 4000)}` : ""}`,
    );
  }
  return String(result.stdout ?? "");
}

async function verifyLogical(options: Options): Promise<void> {
  const startedAt = Date.now();
  const store = remoteStore();
  const manifest = await fetchManifest(store, options.setId ?? "latest");
  if (!manifest.logical) {
    throw new Error(`Backup set ${manifest.id} has no logical component`);
  }
  const identityFile = env("BACKUP_AGE_IDENTITY_FILE");
  if (!identityFile) {
    throw new Error(
      "BACKUP_AGE_IDENTITY_FILE must point at the age private key (operator machine only; never on the prod host)",
    );
  }
  const image = env("BACKUP_POSTGRES_IMAGE") ?? DEFAULT_POSTGRES_IMAGE;
  const workDir = join(tmpdir(), `pharmeazor-verify-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  const container = `pharmeazor-backup-verify-${randomUUID().slice(0, 8)}`;
  const password = randomUUID().replaceAll("-", "").slice(0, 24);
  let keepContainer = options.keepScratch;
  try {
    const agePath = join(workDir, "logical.dump.age");
    await mkdir(dirname(agePath), { recursive: true });
    await Bun.write(agePath, store.client.file(manifest.logical.key));
    const downloaded = await hashFile(agePath);
    if (
      downloaded.sha256 !== manifest.logical.sha256 ||
      downloaded.bytes !== manifest.logical.bytes
    ) {
      throw new Error(`Downloaded logical dump does not match manifest ${manifest.id}`);
    }
    const dumpPath = join(workDir, "logical.dump");
    // The identity path is intentionally not resolved against ROOT: a
    // docker-wrapped age (BACKUP_AGE_BIN) needs the path as seen inside its
    // container. Plain local age resolves it against the spawn cwd (ROOT).
    await ageStream(["-d", "-i", identityFile], agePath, dumpPath, "age decrypt");
    dockerRun(
      [
        "run",
        "-d",
        "--name",
        container,
        "-e",
        "POSTGRES_USER=postgres",
        "-e",
        `POSTGRES_PASSWORD=${password}`,
        "-e",
        "POSTGRES_DB=pharmeazor",
        "-p",
        `127.0.0.1:${options.port}:5432`,
        image,
      ],
      "start scratch Postgres",
    );
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const probe = spawnSync(
        "docker",
        ["exec", container, "pg_isready", "-U", "postgres", "-d", "pharmeazor"],
        {
          cwd: ROOT,
          encoding: "utf8",
        },
      );
      if (probe.status === 0) {
        ready = true;
        break;
      }
      await Bun.sleep(2000);
    }
    if (!ready) throw new Error("Scratch Postgres did not become ready");
    dockerRun(["cp", dumpPath, `${container}:/tmp/verify.dump`], "copy dump");
    dockerRun(
      [
        "exec",
        container,
        "pg_restore",
        "-U",
        "postgres",
        "-d",
        "pharmeazor",
        "--no-owner",
        "--no-privileges",
        "--exit-on-error",
        "--single-transaction",
        "/tmp/verify.dump",
      ],
      "pg_restore",
    );
    const query = (sql: string): string =>
      dockerRun(
        ["exec", container, "psql", "-U", "postgres", "-d", "pharmeazor", "-At", "-c", sql],
        "psql",
      ).trim();
    const vectorVersion = query("SELECT extversion FROM pg_extension WHERE extname='vector';");
    const tableCount = Number.parseInt(
      query("SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname='public';") || "0",
      10,
    );
    if (!vectorVersion) throw new Error("Restored database has no vector extension");
    if (!Number.isFinite(tableCount) || tableCount < 5) {
      throw new Error(`Restored database has only ${tableCount} public tables`);
    }
    const counts: Record<string, number> = {};
    for (const table of ["users", "retrieval_chunks"]) {
      const exists = query(
        `SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname='public' AND tablename='${table}';`,
      );
      if (exists === "1") {
        counts[table] = Number.parseInt(
          query(`SELECT count(*) FROM public."${table}";`) || "0",
          10,
        );
      }
    }
    const verifyWorker = join(ROOT, "packages/database/src/workers/database/verify.ts");
    let databaseVerify = "skipped (worker not present)";
    if (existsSync(verifyWorker)) {
      const url = `postgresql://postgres:${password}@127.0.0.1:${options.port}/pharmeazor`;
      const worker = spawnSync(process.execPath, ["run", verifyWorker], {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, DATABASE_URL: url },
      });
      if (worker.error || worker.status !== 0) {
        const detail = [String(worker.stderr ?? "").trim(), String(worker.stdout ?? "").trim()]
          .filter(Boolean)
          .join("\n");
        throw new Error(
          `database verify worker failed${worker.error ? `: ${worker.error.message}` : ""}${detail ? `:\n${detail.slice(0, 2000)}` : ""}`,
        );
      }
      databaseVerify = "passed";
    }
    const result = {
      ok: true,
      setId: manifest.id,
      logicalKey: manifest.logical.key,
      vectorVersion,
      tableCount,
      counts,
      databaseVerify,
      durationMs: Date.now() - startedAt,
    };
    console.log(JSON.stringify(options.json ? result : { ...result, ok: true }, null, 2));
    if (options.keepScratch) {
      keepContainer = true;
      console.error(
        `Scratch container kept: ${container} on 127.0.0.1:${options.port} (remove with: docker rm -f ${container})`,
      );
    }
  } finally {
    if (!keepContainer) {
      spawnSync("docker", ["rm", "-f", container], { cwd: ROOT, encoding: "utf8" });
    }
    await rm(workDir, { recursive: true, force: true });
  }
}

function parseArgs(argv: readonly string[]): Options {
  let command: Command = "list";
  let kind: ComponentKind | null = null;
  let file: string | null = null;
  let dir: string | null = null;
  let label: string | null = null;
  let runId: string | null = null;
  let setIdValue: string | null = null;
  let pitrInfo: string | null = null;
  let logicalMeta: string | null = null;
  let eveMeta: string | null = null;
  let graphMeta: string | null = null;
  let neo4jState: string | null = null;
  let trigger: Trigger = "manual";
  let envFile: string | null = null;
  let dryRun = false;
  let json = false;
  let force = false;
  let keepScratch = false;
  let port = 55439;
  const commands = new Set<Command>([
    "put",
    "set",
    "list",
    "graph-artifacts",
    "verify-logical",
    "help",
  ]);
  const args = [...argv];
  const first = args[0];
  if (first && commands.has(first as Command)) {
    command = first as Command;
    args.shift();
  }
  const value = (name: string, index: number): string => {
    const arg = args[index] ?? "";
    const inline = arg.startsWith(`${name}=`) ? arg.slice(name.length + 1) : null;
    if (inline !== null) return inline;
    const next = args[index + 1];
    if (next === undefined) throw new Error(`${name} requires a value`);
    return next;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    const nextIsValue = (name: string): boolean => arg === name || arg.startsWith(`${name}=`);
    if (arg === "--help" || arg === "-h") command = "help";
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--json") json = true;
    else if (arg === "--force") force = true;
    else if (arg === "--keep-scratch") keepScratch = true;
    else if (nextIsValue("--kind")) {
      const raw = value("--kind", index);
      if (raw !== "logical" && raw !== "eve" && raw !== "graph")
        throw new Error(`Unknown --kind ${raw}`);
      kind = raw;
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--file")) {
      file = value("--file", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--dir")) {
      dir = value("--dir", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--label")) {
      label = value("--label", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--run-id")) {
      runId = value("--run-id", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--set")) {
      setIdValue = value("--set", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--pitr-info")) {
      pitrInfo = value("--pitr-info", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--logical")) {
      logicalMeta = value("--logical", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--eve")) {
      eveMeta = value("--eve", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--graph")) {
      graphMeta = value("--graph", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--neo4j-state")) {
      neo4jState = value("--neo4j-state", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--env-file")) {
      envFile = value("--env-file", index);
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--trigger")) {
      const raw = value("--trigger", index);
      if (raw !== "schedule" && raw !== "predeploy" && raw !== "manual" && raw !== "weekly") {
        throw new Error(`Unknown --trigger ${raw}`);
      }
      trigger = raw;
      if (!arg.includes("=")) index += 1;
    } else if (nextIsValue("--port")) {
      port = Number.parseInt(value("--port", index), 10);
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("--port must be a valid TCP port");
      if (!arg.includes("=")) index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return {
    command,
    kind,
    file,
    dir,
    label,
    runId,
    setId: setIdValue,
    pitrInfo,
    logicalMeta,
    eveMeta,
    graphMeta,
    neo4jState,
    trigger,
    envFile,
    dryRun,
    json,
    force,
    keepScratch,
    port,
  };
}

function usage(): string {
  return `Production backup sets in R2 (docs/BACKUP.md).

Usage: bun run db:backup <command> [options]

Commands:
  put --kind logical|eve --file PATH [--label ID]
                                   upload one encrypted component, print its metadata JSON
  set [--pitr-info FILE] [--logical META.json|-] [--eve META.json|-]
      [--graph META.json|-] [--neo4j-state FILE] --trigger T
                                   write the backup-set manifest for this restore point
  list                             list backup sets, newest first
  graph-artifacts --dir PATH --run-id ID
                                   tar + age-encrypt Neo4j candidate artifacts and upload
  verify-logical --set ID|latest   download, decrypt, and restore the logical dump into a scratch Postgres

Options:
  --env-file PATH                  default .env.production, else .env.local
  --dry-run                        print metadata/manifest without uploading
  --json                           machine-readable output
  --force                          replace an existing immutable object (not recommended)
  --keep-scratch                   keep the verify scratch container
  --port N                         scratch Postgres port (default 55439)`;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  loadEnvironment(options.envFile);
  if (options.command === "help") {
    console.log(usage());
    return;
  }
  switch (options.command) {
    case "put":
      await putComponent(options);
      break;
    case "set":
      await buildSet(options);
      break;
    case "list":
      await listSets(options);
      break;
    case "graph-artifacts":
      await graphArtifacts(options);
      break;
    case "verify-logical":
      await verifyLogical(options);
      break;
  }
}

if (import.meta.main) {
  main().catch((cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (process.argv.includes("--json")) {
      console.error(JSON.stringify({ ok: false, error: message }));
    } else {
      console.error(`db:backup: ${message}`);
    }
    process.exitCode = 1;
  });
}

export { parsePitrInfo, setId, validateManifest };
