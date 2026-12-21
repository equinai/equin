import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import {
  readFile,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { dirname } from "node:path";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { Namespace } from "@plugins/infra/plugins/namespace/core";
import { worktreeArtifacts } from "./paths";

// One namespace's data-dirs manifest as a FILE: its format, how it is parsed,
// and the atomic writers. A leaf — no registry import — so the registry
// (`./data-dir.ts`) can record into it without a cycle; what the manifests
// are for is `./data-dirs-manifest.ts`.

/** Current on-disk format. Bumped when the shape below stops being readable as-is. */
export const MANIFEST_VERSION = 1;

/**
 * The two sets an audit compares the real root against — DERIVED from the
 * evaluated registry, never from parsing `data-dirs/index.ts` sources.
 *
 * That distinction is load-bearing: `infra/host/host-admission` builds one
 * `locks/<id>` declaration per entry of `HOST_POOLS`, so a declared name is
 * not always a literal that appears anywhere in the file. A source-scanning
 * reader would miss exactly those and report them as orphans.
 */
export interface DeclaredSets {
  /** `${kind}/${name}` — what the second-level (inside a kind directory) rule compares against. */
  keys: string[];
  /**
   * First path segment of every declaration carrying a `legacyLocation` — what
   * the top-level rule compares against. The FIRST segment only: a legacy path
   * may reach deeper than the root's own listing, and what such a declaration
   * clears is exactly one top-level entry.
   */
  rootEntries: string[];
  /**
   * Every log claim, as `<kind>/<name>:<pattern>` ({@link publishedLogClaim}) —
   * what `paths:logs-claimed` excuses a file by when another live branch
   * declares it. Absent from a manifest written before claims existed: such a
   * namespace claims nothing.
   */
  logClaims: string[];
}

export interface DataDirsManifest extends DeclaredSets {
  version: number;
  namespace: string;
  writtenAt: string;
}

// Unique per write, not per process: one process may write its manifest from
// several places at once (a boot publication, `ensure()` records).
let tmpSeq = 0;

// One write at a time per namespace within a process: a record's read and
// write must not straddle another write (a boot publication landing between
// them would be overwritten by the older set plus one key).
const writeChains = new Map<string, Promise<unknown>>();
function serialized<T>(
  namespace: Namespace,
  work: () => Promise<T>,
): Promise<T> {
  const next = (writeChains.get(namespace) ?? Promise.resolve()).then(
    work,
    work,
  );
  writeChains.set(namespace, next);
  return next;
}

/**
 * Publish this namespace's declared set, atomically (write a sibling temp file,
 * then rename). A reader in another checkout must never observe a half-written
 * manifest — it would attribute fewer entries than the namespace really owns,
 * i.e. report another agent's live directory as an orphan, which is the exact
 * failure this file exists to end.
 */
export function writeDataDirsManifestSync(
  namespace: Namespace,
  sets: DeclaredSets,
  path: AppPath = worktreeArtifacts.dataDirs(namespace),
): string {
  const manifest = buildManifest(namespace, sets);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}.${++tmpSeq}`;
  writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(tmp, path);
  return path;
}

/** {@link writeDataDirsManifestSync} without blocking the event loop — same atomic tmp + rename. */
export function writeDataDirsManifest(
  namespace: Namespace,
  sets: DeclaredSets,
): Promise<string> {
  return serialized(namespace, () =>
    writeDataDirsManifestUnserialized(namespace, sets),
  );
}

async function writeDataDirsManifestUnserialized(
  namespace: Namespace,
  sets: DeclaredSets,
  path: AppPath = worktreeArtifacts.dataDirs(namespace),
): Promise<string> {
  const manifest = buildManifest(namespace, sets);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}.${++tmpSeq}`;
  await writeFile(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(tmp, path);
  return path;
}

export function buildManifest(
  namespace: Namespace,
  sets: DeclaredSets,
): DataDirsManifest {
  return {
    version: MANIFEST_VERSION,
    namespace,
    writtenAt: new Date().toISOString(),
    ...sets,
  };
}

export function parseManifest(raw: string): DataDirsManifest | string {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    return `not JSON (${(err as Error).message})`;
  }
  if (typeof value !== "object" || value === null) return "not an object";
  const m = value as Partial<DataDirsManifest>;
  if (m.version !== MANIFEST_VERSION)
    return `version ${String(m.version)}, expected ${MANIFEST_VERSION}`;
  if (typeof m.namespace !== "string") return "no namespace";
  const isStrings = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((s) => typeof s === "string");
  if (!isStrings(m.keys)) return "keys is not a string[]";
  if (!isStrings(m.rootEntries)) return "rootEntries is not a string[]";
  if (m.logClaims !== undefined && !isStrings(m.logClaims))
    return "logClaims is not a string[]";
  return {
    version: m.version,
    namespace: m.namespace,
    writtenAt: typeof m.writtenAt === "string" ? m.writtenAt : "",
    keys: m.keys,
    rootEntries: m.rootEntries,
    logClaims: m.logClaims ?? [],
  };
}

/** What one declaration adds to its namespace's manifest. */
export interface ManifestRecord {
  key: string;
  rootEntry: string | undefined;
  logClaims: readonly string[];
}

/**
 * The manifest `record` turns `existing` into, or `null` when it already says
 * all of it.
 */
function withRecord(
  existing: DataDirsManifest | undefined,
  add: ManifestRecord,
): DeclaredSets | null {
  if (
    existing !== undefined &&
    existing.keys.includes(add.key) &&
    (add.rootEntry === undefined ||
      existing.rootEntries.includes(add.rootEntry)) &&
    add.logClaims.every((c) => existing.logClaims.includes(c))
  )
    return null;
  const union = (a: readonly string[], b: readonly string[]): string[] =>
    [...new Set([...a, ...b])].sort();
  return {
    keys: union(existing?.keys ?? [], [add.key]),
    rootEntries: union(
      existing?.rootEntries ?? [],
      add.rootEntry === undefined ? [] : [add.rootEntry],
    ),
    logClaims: union(existing?.logClaims ?? [], add.logClaims),
  };
}

/** A manifest's text parsed, `undefined` when it is absent or unusable (then replaced). */
function existingManifest(
  raw: string | undefined,
): DataDirsManifest | undefined {
  if (raw === undefined) return undefined;
  const parsed = parseManifest(raw);
  return typeof parsed === "string" ? undefined : parsed;
}

function absentAsUndefined(err: unknown): undefined {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR") return undefined;
  throw err;
}

/**
 * Add one declaration to `namespace`'s manifest, keeping everything it already
 * lists (a manifest that cannot be read is replaced). For a process creating a
 * declared directory its namespace's last publication may not list: it runs
 * the checkout's source, not its last build (`./data-dir.ts`, § What a process
 * creates is published). Same atomic tmp + rename. `path`: the manifest on
 * another root than this process's (a test creating a directory of the
 * machine's records it there).
 *
 * Serialized with every other write of this process's; across processes it is
 * read-modify-write without a lock: two processes recording at the same
 * instant can lose one key, which reads as that directory unattributed
 * until the next record or boot publication — a false orphan report, never
 * lost data.
 */
export async function recordInDataDirsManifest(
  namespace: Namespace,
  add: ManifestRecord,
  path: AppPath = worktreeArtifacts.dataDirs(namespace),
): Promise<void> {
  await serialized(namespace, async () => {
    const raw = await readFile(path, "utf8").catch(absentAsUndefined);
    const next = withRecord(existingManifest(raw), add);
    if (next !== null)
      await writeDataDirsManifestUnserialized(namespace, next, path);
  });
}

/** {@link recordInDataDirsManifest}, holding the thread. */
export function recordInDataDirsManifestSync(
  namespace: Namespace,
  add: ManifestRecord,
  path: AppPath = worktreeArtifacts.dataDirs(namespace),
): void {
  let raw: string | undefined;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    raw = absentAsUndefined(err);
  }
  const next = withRecord(existingManifest(raw), add);
  if (next !== null) writeDataDirsManifestSync(namespace, next, path);
}
