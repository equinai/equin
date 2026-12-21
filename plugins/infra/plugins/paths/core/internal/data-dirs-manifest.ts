import {
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { Dirent } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  lstat,
  readdir,
  readFile,
  readFileSync,
  readdirSync,
  statSync,
} from "@plugins/packages/plugins/timed-fs/core";
import {
  asNamespace,
  isNamespace,
  MAIN_WORKTREE_NAME,
  type Namespace,
} from "@plugins/infra/plugins/namespace/core";
// Relative siblings: this file lives INSIDE the `paths` plugin, so the
// `@plugins/infra/plugins/paths/core` alias would cycle back through the barrel
// that re-exports it. Same reasoning as `data-dir.ts` importing `./paths`.
import { OPEN_KINDS, type DataDir } from "./data-dir";
import { resolveDataRoot, worktreeArtifacts, worktreesDir } from "./paths";
import { publishedLogClaim } from "./log-claims";
import {
  parseManifest,
  type DataDirsManifest,
  type DeclaredSets,
} from "./manifest-file";
export type { DataDirsManifest, DeclaredSets } from "./manifest-file";
export {
  writeDataDirsManifest,
  writeDataDirsManifestSync,
} from "./manifest-file";

// What each namespace on this machine DECLARES under the shared data root.
//
// `~/.equin/` is host-global: every namespace on the box writes into it,
// so it holds the union of every branch that has ever run here. A checkout's
// `defineDataDir` registry is one branch's view of that root. The two have
// different lifetimes, and comparing them directly is what made
// `paths:no-undeclared-data-dirs` fail a worktree's build on
// `state/agent-write-ledger` — a directory a concurrently-running agent's
// branch had declared correctly and not yet merged (2026-08-30, worktree
// `att-1788099811-aioc`). The failure was unactionable by construction: the
// directory belonged to another live session, so there was nothing safe to
// delete and nothing legitimate to declare.
//
// The repair is to make the RULE as host-global as its subject. Each namespace
// publishes what it declares to its own `worktreeArtifacts.dataDirs(...)`, and
// the audit reads the union — so an entry another live worktree owns is
// recognised as owned rather than reported as an orphan.
//
// See research/2026-09-01-global-host-scoped-data-root-audit.md.

/**
 * The two sets, from the registry. ONE derivation, shared by the writer that
 * publishes a namespace's manifest and by the audit computing its own local
 * sets — so what a checkout publishes and what it checks itself against cannot
 * drift into two different answers.
 */
export function declaredSets(
  declared: ReadonlyMap<string, DataDir>,
): DeclaredSets {
  const rootEntries = new Set<string>();
  const logClaims: string[] = [];
  for (const [key, dir] of declared) {
    const legacy = dir.spec.legacyLocation;
    if (legacy) rootEntries.add(legacy.path.split("/")[0]!);
    for (const claim of dir.spec.logs ?? [])
      logClaims.push(publishedLogClaim(key, claim.pattern));
  }
  return {
    keys: [...declared.keys()].sort(),
    rootEntries: [...rootEntries].sort(),
    logClaims: logClaims.sort(),
  };
}

/** A manifest that could not be read, and why — never silently skipped. */
export interface UnreadableManifest {
  namespace: string;
  reason: string;
}

export interface ForeignManifests {
  manifests: DataDirsManifest[];
  /**
   * Namespaces whose manifest exists but could not be used. Reported by the
   * audit rather than swallowed: a namespace that publishes garbage attributes
   * nothing, so its live directories would surface as orphans, and the reason
   * for that has to be visible somewhere.
   */
  unreadable: UnreadableManifest[];
}

/**
 * Every namespace's manifest that EXISTS, as `${namespace}:${mtimeMs}:${size}` —
 * a stat, never a parse, because this runs on every check including the ones
 * that hit the cache.
 *
 * For the audit's `cacheSignature()`. Folding these in is what stops a PASS
 * recorded while another checkout excused an entry from outliving that
 * checkout's removal: the root listing does not change when a namespace goes
 * away, so without this the verdict would replay green over a directory that
 * has since become a real orphan.
 *
 * Unlike {@link readForeignManifestsSync} this takes no `self` and excludes
 * nothing. A signature may cover MORE than the verdict reads — that only costs
 * a re-run — and taking no self is what keeps it callable from a synchronous
 * `cacheSignature()`, which has no worktree root to derive one from.
 */
export function manifestStampsSync(): string[] {
  const stamps: string[] = [];
  for (const name of listNamespacesSync()) {
    const st = statManifestSync(worktreeArtifacts.dataDirs(asNamespace(name)));
    if (st) stamps.push(`${name}:${st.mtimeMs}:${st.size}`);
  }
  return stamps;
}

/**
 * Namespaces with a data dir on this machine, sorted.
 *
 * DIRECTORIES only, and that is not belt-and-braces. The worktrees dir also
 * holds loose registry FILES beside the namespace dirs (`central.json`,
 * `<main namespace>.json`, …), and `isNamespace` says yes to those — `central.json`
 * is a perfectly legal two-label namespace name. Filtering by name alone
 * therefore asked for `central.json/data-dirs.json`, which fails with ENOTDIR,
 * and `throwIfNoEntry: false` suppresses only ENOENT — so the audit threw
 * instead of running.
 */
function listNamespacesSync(): string[] {
  let entries;
  try {
    entries = readdirSync(worktreesDir(), { withFileTypes: true });
  } catch (err) {
    // A machine that has never run a build has no worktrees dir at all. Any
    // other failure is a real fault and rethrows.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  return entries
    .filter((e) => e.isDirectory() && isNamespace(e.name))
    .map((e) => e.name)
    .sort();
}

/**
 * `stat` a manifest, or `undefined` when there is no file to read there.
 *
 * ENOTDIR is folded in with ENOENT deliberately: both answer the only question
 * being asked — "is there a manifest at this path" — with no. A symlinked
 * namespace dir pointing at a file would otherwise crash the whole audit over
 * one namespace's oddity.
 */
function statManifestSync(
  path: AppPath,
): ReturnType<typeof statSync> | undefined {
  try {
    const st = statSync(path);
    return st.isFile() ? st : undefined;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw err;
  }
}

/**
 * A manifest's text, or `undefined` when there is no file to read there — one
 * read, no `stat` first: the read answers "is there a file" by itself, and a
 * scan of every namespace's manifest makes hundreds of these. ENOENT, ENOTDIR
 * and EISDIR all answer no, for the reasons {@link statManifestSync} gives.
 */
function readManifestTextSync(path: AppPath): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR")
      return undefined;
    throw err;
  }
}

/**
 * Every OTHER namespace's manifest on this machine.
 *
 * `self` is excluded because the audit already holds its own registry in
 * memory — reading it back off disk would let a stale manifest excuse an entry
 * the running checkout no longer declares, turning this checkout's own orphan
 * into someone else's problem.
 *
 * A namespace with no manifest contributes nothing and is not an error: it has
 * not booted since manifests existed, or never boots at all. The cost is an
 * unattributed entry, which reads as an ordinary undeclared one.
 */
export function readForeignManifestsSync(self: string): ForeignManifests {
  const manifests: DataDirsManifest[] = [];
  const unreadable: UnreadableManifest[] = [];

  for (const name of listNamespacesSync()) {
    if (name === self) continue;
    const raw = readManifestTextSync(
      worktreeArtifacts.dataDirs(asNamespace(name)),
    );
    if (raw === undefined) continue;
    const parsed = parseManifest(raw);
    if (typeof parsed === "string") {
      unreadable.push({ namespace: name, reason: parsed });
      continue;
    }
    manifests.push(parsed);
  }
  return { manifests, unreadable };
}

/**
 * The main namespace's own manifest — what merged code declares — or `null`
 * when it has not published one (a machine whose main never booted) or it
 * cannot be used. One read, for a caller on a hot path (an agent hook) that
 * cannot afford {@link readForeignManifestsSync}'s scan of every namespace.
 */
export function readMainManifestSync(): DataDirsManifest | null {
  const path = worktreeArtifacts.dataDirs(asNamespace(MAIN_WORKTREE_NAME));
  if (!statManifestSync(path)) return null;
  const parsed = parseManifest(readFileSync(path, "utf8"));
  return typeof parsed === "string" ? null : parsed;
}

/** Which namespaces declare each of `names`, for the names any of them declares. */
function attributeAgainst(
  names: readonly string[],
  manifests: readonly DataDirsManifest[],
  pick: (m: DataDirsManifest) => readonly string[],
): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const manifest of manifests) {
    const declared = new Set(pick(manifest));
    for (const name of names) {
      if (!declared.has(name)) continue;
      const list = owners.get(name);
      if (list) list.push(manifest.namespace);
      else owners.set(name, [manifest.namespace]);
    }
  }
  return owners;
}

/**
 * Split candidate offenders into the ones another live namespace declares and
 * the ones nobody does.
 *
 * Pure, and the whole of the new decision — so the rule can be tested without a
 * real data root under it.
 */
export function partitionByOwner(
  candidates: readonly string[],
  manifests: readonly DataDirsManifest[],
  which: "keys" | "rootEntries",
): { orphans: string[]; attributed: Map<string, string[]> } {
  const attributed = attributeAgainst(candidates, manifests, (m) =>
    which === "keys" ? m.keys : m.rootEntries,
  );
  return {
    orphans: candidates.filter((c) => !attributed.has(c)),
    attributed,
  };
}

/** `state/x (att-1, att-2)` — one attributed entry, as a person reads it. */
export function describeAttribution(
  attributed: ReadonlyMap<string, string[]>,
): string {
  return [...attributed.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, owners]) => `${name} (${[...owners].sort().join(", ")})`)
    .join(", ");
}

// ── Orphaned declarations: recorded at a namespace's removal, settled by main ─
//
// A namespace's manifest dies with it (`removeWorktreeSpec` removes its whole
// registry dir), but the host-global directories it declared do not. When it
// was the LAST namespace declaring one — a branch that never merged (an
// experiment's `logs/fd-ledger`), or a directory main has since retired that
// only old namespaces still declared — the directory turned from "owned by
// another live worktree" into an orphan at the reap, and
// `paths:no-undeclared-data-dirs` filed it every hour from then on, with
// nothing left on the machine that could say what it was
// (report-1797294181-ywnhgi: `logs/fd-ledger`, written 2026-09-15, its
// namespace reaped 2026-12-15 00:01, reported from 00:23).
//
// Two halves, because the removal is the last moment anything knows who owned
// the directory, but not a moment that can safely decide it is unowned:
//
// 1. RECORD, at the removal: every `<kind>/<name>` the going namespace
//    declared that main's manifest does not, and that is on disk, gets a
//    tombstone (`{ key, lastDeclaredBy, recordedAt }`). Nothing moves.
// 2. SETTLE, at main's boot (the one process allowed to move shared data, as
//    for `movedFrom`): a tombstone whose key is declared again — by main's OWN
//    evaluated registry (not its manifest, which lags a push until main
//    boots), a declared move's old location, or any live namespace's manifest
//    — is dropped (that namespace's own removal records it again). One whose
//    directory is gone is dropped. One older than the grace period and owned
//    by nothing moves into `deprecated/<kind>/<name>` — the quarantine the
//    check names for an orphan; moved, never deleted, since a `state`
//    directory can hold the only copy of something.
//
// The grace period covers what a manifest cannot say: a live branch whose
// backend has not booted since it declared the directory publishes nothing
// for it. A week is longer than any such branch goes without a build.
// Meanwhile the check reports a tombstoned orphan as pending, not as a
// failure.

/** How long a recorded orphan waits before main's boot may quarantine it. */
export const ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** The quarantine kind an orphan moves into: `deprecated/<kind>/<name>`. */
const QUARANTINE_KIND = "deprecated";

const ORPHAN_TOMBSTONE_VERSION = 1;

/** One directory whose last known declarer was removed. */
export interface OrphanTombstone {
  version: number;
  /** `<kind>/<name>`. */
  key: string;
  /** The namespace whose removal recorded it. */
  lastDeclaredBy: string;
  recordedAt: string;
}

/** `<kind>/<name>` as `defineDataDir` admits a name — what a key must be to be acted on. */
const DATA_DIR_KEY_RE = /^[a-z]+\/[a-z0-9][a-z0-9-]*$/;

function isActionableKey(key: string): boolean {
  return DATA_DIR_KEY_RE.test(key) && !OPEN_KINDS.has(key.split("/")[0]!);
}

/** What a namespace's removal may leave orphaned — read BEFORE its registry dir goes. */
export interface SoleDeclarations {
  namespace: string;
  /** Keys it declared that main's manifest does not and that are on disk. */
  keys: string[];
}

/**
 * The directories `namespace` declared that main's manifest does not, and that
 * exist — read while its manifest is still there. Over-inclusive on purpose
 * (another live namespace may declare one too): settlement re-judges every
 * tombstone against everything that declares at that time, so a record here
 * is never a verdict. No manifest (never booted): nothing.
 */
export async function soleDeclarationsOf(
  namespace: Namespace,
): Promise<SoleDeclarations> {
  if (namespace === MAIN_WORKTREE_NAME)
    throw new Error("soleDeclarationsOf: the main namespace is never removed");
  const own = await readManifest(namespace);
  if (own === null || "unreadable" in own) return { namespace, keys: [] };
  const main = await readManifest(MAIN_WORKTREE_NAME);
  const mainKeys = new Set(
    main !== null && !("unreadable" in main) ? main.keys : [],
  );
  const root = resolveDataRoot();
  const keys: string[] = [];
  for (const key of own.keys) {
    if (!isActionableKey(key) || mainKeys.has(key)) continue;
    if (await existsNoFollow(joinAppPath(root, key))) keys.push(key);
  }
  return { namespace, keys };
}

function tombstoneFile(dir: AppPath, key: string): AppPath {
  return joinAppPath(dir, `${key.replace("/", "~")}.json`);
}

/** Per-process counter making each tombstone write's temp name its own. */
let tombstoneSeq = 0;

/** Write a tombstone per key (rewriting one already there: its last declarer is this one now). */
export async function recordOrphanTombstones(
  dir: AppPath,
  sole: SoleDeclarations,
  now: Date = new Date(),
): Promise<void> {
  if (sole.keys.length === 0) return;
  await mkdir(dir, { recursive: true });
  for (const key of sole.keys) {
    const stone: OrphanTombstone = {
      version: ORPHAN_TOMBSTONE_VERSION,
      key,
      lastDeclaredBy: sole.namespace,
      recordedAt: now.toISOString(),
    };
    const path = tombstoneFile(dir, key);
    // Unique per write, not per process: a sweep reaps several namespaces at
    // once, and two of them may record the same key.
    const tmp = `${path}.tmp.${process.pid}.${++tombstoneSeq}`;
    await writeFile(tmp, `${JSON.stringify(stone)}\n`);
    await rename(tmp, path);
  }
}

/** Every tombstone in `dir`. A file that is not one throws, naming it — never skipped. */
export async function readOrphanTombstones(
  dir: AppPath,
): Promise<OrphanTombstone[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: OrphanTombstone[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) continue; // a writer's `.tmp.<pid>`
    const path = joinAppPath(dir, name);
    const value = JSON.parse(
      await readFile(path, "utf8"),
    ) as Partial<OrphanTombstone>;
    if (
      value.version !== ORPHAN_TOMBSTONE_VERSION ||
      typeof value.key !== "string" ||
      !isActionableKey(value.key) ||
      typeof value.lastDeclaredBy !== "string" ||
      typeof value.recordedAt !== "string" ||
      Number.isNaN(Date.parse(value.recordedAt))
    )
      throw new Error(
        `${path} is not an orphan tombstone: ${JSON.stringify(value)}`,
      );
    out.push(value as OrphanTombstone);
  }
  return out;
}

/** What settling one tombstone did. */
export type OrphanSettlement =
  | { key: string; outcome: "owned"; by: string }
  | { key: string; outcome: "gone" }
  | { key: string; outcome: "waiting"; until: string }
  | { key: string; outcome: "quarantined"; to: string; lastDeclaredBy: string };

/**
 * Settle every tombstone — from main's boot only (the caller checks that this
 * process may move shared data). `declared` is what main's OWN code declares,
 * evaluated strictly: its keys and every declared move's old location.
 * Every live namespace's manifest is read too; if any is unreadable, nothing
 * is quarantined this time (its namespace's directories are unknown).
 */
export async function settleOrphanTombstones(opts: {
  dir: AppPath;
  declared: ReadonlySet<string>;
  now?: Date;
}): Promise<OrphanSettlement[]> {
  const stones = await readOrphanTombstones(opts.dir);
  if (stones.length === 0) return [];
  const now = (opts.now ?? new Date()).getTime();
  const foreign = await readAllManifests(MAIN_WORKTREE_NAME);
  const root = resolveDataRoot();
  const out: OrphanSettlement[] = [];
  for (const stone of stones) {
    const owner = opts.declared.has(stone.key)
      ? MAIN_WORKTREE_NAME
      : foreign.manifests.find((m) => m.keys.includes(stone.key))?.namespace;
    const from = joinAppPath(root, stone.key);
    if (owner !== undefined) {
      out.push({ key: stone.key, outcome: "owned", by: owner });
    } else if (!(await existsNoFollow(from))) {
      out.push({ key: stone.key, outcome: "gone" });
    } else {
      const due = Date.parse(stone.recordedAt) + ORPHAN_GRACE_MS;
      if (due > now || foreign.unreadable.length > 0) {
        out.push({
          key: stone.key,
          outcome: "waiting",
          until: new Date(due).toISOString(),
        });
        continue;
      }
      const to = await freeQuarantineName(root, stone.key);
      await mkdir(dirname(joinAppPath(root, to)), { recursive: true });
      await rename(from, joinAppPath(root, to));
      out.push({
        key: stone.key,
        outcome: "quarantined",
        to,
        lastDeclaredBy: stone.lastDeclaredBy,
      });
    }
    await dropTombstoneIfUnchanged(opts.dir, stone);
  }
  return out;
}

/**
 * Remove a settled tombstone — unless a removal rewrote it since it was read
 * (a newer `recordedAt`): that record is about a later removal and is judged
 * at the next boot.
 */
async function dropTombstoneIfUnchanged(
  dir: AppPath,
  read: OrphanTombstone,
): Promise<void> {
  const path = tombstoneFile(dir, read.key);
  let now: Partial<OrphanTombstone>;
  try {
    now = JSON.parse(await readFile(path, "utf8")) as Partial<OrphanTombstone>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  if (now.recordedAt === read.recordedAt) await rm(path, { force: true });
}

/** `deprecated/<key>`, or `deprecated/<key>.<n>` past an earlier quarantine of the same name. */
async function freeQuarantineName(root: AppPath, key: string): Promise<string> {
  const base = `${QUARANTINE_KIND}/${key}`;
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? base : `${base}.${n}`;
    if (!(await existsNoFollow(joinAppPath(root, candidate)))) return candidate;
  }
}

async function existsNoFollow(path: AppPath): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** Every namespace's manifest but `self`'s, without holding the thread. */
async function readAllManifests(self: string): Promise<ForeignManifests> {
  const manifests: DataDirsManifest[] = [];
  const unreadable: UnreadableManifest[] = [];
  let entries: Dirent[];
  try {
    entries = await readdir(worktreesDir(), { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    entries = [];
  }
  for (const e of entries) {
    if (!e.isDirectory() || !isNamespace(e.name) || e.name === self) continue;
    const m = await readManifest(asNamespace(e.name));
    if (m === null) continue;
    if ("unreadable" in m)
      unreadable.push({ namespace: e.name, reason: m.unreadable });
    else manifests.push(m);
  }
  return { manifests, unreadable };
}

/** One namespace's manifest, `null` when it published none, or why it cannot be used. */
async function readManifest(
  ns: Namespace,
): Promise<DataDirsManifest | null | { unreadable: string }> {
  let raw: string;
  try {
    raw = await readFile(worktreeArtifacts.dataDirs(ns), "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR")
      return null;
    throw err;
  }
  const parsed = parseManifest(raw);
  return typeof parsed === "string" ? { unreadable: parsed } : parsed;
}
