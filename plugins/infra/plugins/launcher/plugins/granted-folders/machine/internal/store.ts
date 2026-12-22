import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { folderGrantsDir } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import { dataRoot } from "@plugins/infra/plugins/paths/core";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { createKeyedMutex } from "@plugins/packages/plugins/keyed-mutex/core";
import { sha256Hex } from "@plugins/packages/plugins/string-hash/core";
import {
  lstat,
  readdir,
  readFile,
  realpath,
} from "@plugins/packages/plugins/timed-fs/core";
import {
  closedByUserFor,
  FolderGrantsSchema,
  foldersFor,
  NO_FOLDER_GRANTS,
  withAlways,
  withAsker,
  type AlwaysFolder,
  type FolderGrants,
  type FolderWindow,
  type GrantedFolder,
} from "../../core";

// The record is a file, not a table, and not under the data root: every agent
// may write the data root (its builds, the database cluster), so a grant kept
// there would be one an agent could write itself. This place is on no write
// list, and the sandbox and the Write/Edit guard refuse it even inside a
// folder the user did grant (`~/Library`, with Touch ID).

/** The record could not be read: nothing it holds may be assumed. */
export class FolderGrantsUnreadable extends Error {
  constructor(path: string, why: string) {
    super(`The record of granted folders ${path} cannot be read: ${why}`);
    this.name = "FolderGrantsUnreadable";
  }
}

function hasCode(err: unknown, ...codes: string[]): boolean {
  return codes.includes((err as NodeJS.ErrnoException).code ?? "");
}
const isMissing = (err: unknown) => hasCode(err, "ENOENT");

/** A path nothing can be found at: below a file, a link loop, a link to nothing, a folder this account may not look into. */
export class FolderUnreachable extends Error {
  constructor(path: string, why: string) {
    super(`${path} cannot be reached: ${why}`);
    this.name = "FolderUnreachable";
  }
}

/** `path` by its real path: links followed as far as it exists, the rest as typed. */
export async function realFolder(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (err) {
    if (hasCode(err, "ENOTDIR", "ELOOP", "EACCES", "EPERM"))
      throw new FolderUnreachable(path, (err as Error).message);
    if (!isMissing(err)) throw err;
  }
  // Nothing there — or a link to nothing, which would hide where it leads.
  if (await isThere(path))
    throw new FolderUnreachable(path, "it is a link to something missing");
  return join(await realFolder(dirname(path)), basename(path));
}

/** Whether something is AT `path`, a link itself included. */
async function isThere(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

/** The record's folder, as spelled and by real path (the home may be a link): what the sandbox denies by name. */
export async function folderGrantsPlaces(): Promise<string[]> {
  const dir = folderGrantsDir(HOME_DIR, process.platform);
  return [...new Set([dir, await realFolder(dir)])];
}

/**
 * Make a folder the user just granted, so it is there to write in: an agent
 * may write below it, never in the parent that would hold it. Refused when its
 * path leads somewhere else than when it was asked for.
 */
async function makeGranted(path: string): Promise<void> {
  if (!(await stillThatFolder(path)))
    throw new Error(`${path} is no longer the folder that was asked for`);
  await mkdir(path, { recursive: true });
}

/** Read one record; none yet is none granted. */
export async function readRecord(path: string): Promise<FolderGrants> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isMissing(err)) return NO_FOLDER_GRANTS;
    throw new FolderGrantsUnreadable(path, String(err));
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new FolderGrantsUnreadable(path, String(err));
  }
  const parsed = FolderGrantsSchema.safeParse(json);
  if (!parsed.success)
    throw new FolderGrantsUnreadable(path, parsed.error.message);
  return parsed.data;
}

const writes = createKeyedMutex("launcher.granted-folders");

/** Change one record, whole or not at all; windows past their end go with any change. */
export function changeRecord(
  path: string,
  change: (now: FolderGrants) => FolderGrants,
): Promise<void> {
  return writes.run(path, async () => {
    const before = await readRecord(path);
    const next = change(before);
    const now = wallNow("expiry");
    const kept = FolderGrantsSchema.parse({
      always: next.always,
      windows: next.windows.filter((w) => Date.parse(w.expiresAt) > now),
    });
    if (JSON.stringify(kept) === JSON.stringify(before)) return;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const staging = `${path}.${String(process.pid)}.tmp`;
    await writeFile(staging, `${JSON.stringify(kept, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(staging, path);
  });
}

/** This install's records: one file per instance, apart from another install's on this account. */
function recordsDir(): string {
  return join(
    folderGrantsDir(HOME_DIR, process.platform),
    sha256Hex(dataRoot()).slice(0, 12),
  );
}

function recordPath(namespace: string): string {
  return join(recordsDir(), `${namespace}.json`);
}

const ownRecord = () => recordPath(runtimeNamespace());

/** Main's record and, on another instance, its own: a worktree's agents also get what the user always allows on main. */
function readRecords(): Promise<FolderGrants[]> {
  return Promise.all(
    [...new Set<string>([MAIN_WORKTREE_NAME, runtimeNamespace()])].map((ns) =>
      readRecord(recordPath(ns)),
    ),
  );
}

/**
 * Whether a granted folder still is the folder the user allowed. One replaced
 * by a link to somewhere else (itself or a parent), or that cannot be reached,
 * is not: it is left out of every write list, and Settings says so. One
 * deleted since is.
 */
export async function stillThatFolder(path: string): Promise<boolean> {
  try {
    return (await realFolder(path)) === path;
  } catch (err) {
    if (err instanceof FolderUnreachable) return false;
    throw err;
  }
}

/** The granted folders `conversationId`'s agent has on its write list at a start now. */
export async function grantedFoldersOf(
  conversationId: string,
): Promise<GrantedFolder[]> {
  const all = foldersFor(
    await readRecords(),
    conversationId,
    wallNow("expiry"),
  );
  const same = await Promise.all(all.map((f) => stillThatFolder(f.path)));
  return all.filter((_, i) => same[i]);
}

/** The folders the user closed on `conversationId`'s agent before their time: it must not keep them. */
export async function foldersClosedOn(
  conversationId: string,
): Promise<string[]> {
  return closedByUserFor(await readRecords(), conversationId);
}

/** The folders this instance's user always allows, newest first. */
export async function alwaysFolders(): Promise<AlwaysFolder[]> {
  const { always } = await readRecord(ownRecord());
  return [...always].sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** Allow a folder for every agent, and make it when it is not there. */
export async function allowAlways(
  folder: Omit<AlwaysFolder, "askedBy">,
): Promise<void> {
  await makeGranted(folder.path);
  await changeRecord(ownRecord(), (r) => withAlways(r, folder));
}

/** The folders allowed for good to this instance's agents: its own, and main's. */
export async function alwaysFoldersInForce(): Promise<AlwaysFolder[]> {
  const all = (await readRecords()).flatMap((r) => r.always);
  const same = await Promise.all(all.map((f) => stillThatFolder(f.path)));
  return all.filter((_, i) => same[i]);
}

/**
 * Note that `conversationId`'s agent asked for `folder` though it is allowed
 * for good: it started before, and is waiting to be restarted with it. Kept in
 * this instance's record, main's being main's to write: for a folder only main
 * allows, a `held` window here, which opens nothing by itself.
 */
export function joinAlways(
  folder: AlwaysFolder,
  conversationId: string,
): Promise<void> {
  return changeRecord(ownRecord(), (r) =>
    r.always.some((f) => f.path === folder.path)
      ? {
          ...r,
          always: r.always.map((f) =>
            f.path === folder.path
              ? { ...f, askedBy: withAsker(f.askedBy, conversationId) }
              : f,
          ),
        }
      : {
          ...r,
          windows: [
            ...r.windows.filter((w) => w.grantId !== `held:${conversationId}`),
            {
              grantId: `held:${conversationId}`,
              path: folder.path,
              conversationId,
              expiresAt: new Date(wallNow("expiry") + HELD_MS).toISOString(),
              held: true,
            },
          ],
        },
  );
}
const HELD_MS = 60 * 60_000;

/** Take an always-allowed folder back; false when it was not one. */
export async function removeAlways(path: string): Promise<boolean> {
  let removed = false;
  await changeRecord(ownRecord(), (r) => {
    const always = r.always.filter((f) => f.path !== path);
    removed = always.length < r.always.length;
    return { ...r, always };
  });
  return removed;
}

/** Allow a folder to one agent, for a while. */
export async function openFolderWindow(
  window: Omit<FolderWindow, "held" | "closedByUser">,
): Promise<void> {
  await makeGranted(window.path);
  await changeRecord(ownRecord(), (r) => ({
    ...r,
    windows: [...r.windows.filter((w) => w.grantId !== window.grantId), window],
  }));
}

/**
 * Close one agent's window early. By the user, it is kept as closed for a day,
 * so the agent's next turn restarts it without the folder whatever it has
 * running in the background; handed back, it simply goes.
 */
export function closeFolderWindow(
  grantId: string,
  by: "user" | "other",
): Promise<void> {
  return changeRecord(ownRecord(), (r) => ({
    ...r,
    windows:
      by === "user"
        ? r.windows.map((w) =>
            w.grantId === grantId
              ? {
                  ...w,
                  closedByUser: true,
                  expiresAt: new Date(
                    wallNow("expiry") + CLOSED_KEPT_MS,
                  ).toISOString(),
                }
              : w,
          )
        : r.windows.filter((w) => w.grantId !== grantId),
  }));
}

/** Longer than any turn the close waits behind. */
const CLOSED_KEPT_MS = 24 * 60 * 60_000;

/** Remove the records of instances served from `checkouts` (deleted worktrees). */
export async function dropRecordsOf(
  checkouts: readonly string[],
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(recordsDir());
  } catch (err) {
    if (isMissing(err)) return;
    throw err;
  }
  await Promise.all(
    names
      .filter((name) =>
        checkouts.some(
          (c) => name === `${c}.json` || name.endsWith(`.${c}.json`),
        ),
      )
      .map((name) => rm(join(recordsDir(), name), { force: true })),
  );
}
