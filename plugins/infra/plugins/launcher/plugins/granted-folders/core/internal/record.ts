import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";

/** Folders kept at most: the user adds each by a click, and removes them in Settings. */
export const ALWAYS_FOLDERS_MAX = 200;
/** Askers kept per folder, the latest: only one still waiting to be restarted matters. */
export const ASKERS_MAX = 50;
/** Time-limited grants at most: one per conversation, each a few hours long. */
const WINDOWS_MAX = 500;

/** A folder every agent may write from its next start on, until the user removes it. */
export const AlwaysFolderSchema = z.strictObject({
  /** Absolute, by its real path when it was allowed. */
  path: z.string().startsWith("/"),
  /** Who asked for it, and why, as the user read it. */
  conversationId: z.string(),
  /**
   * The conversations that asked for it: that one, and each that asked again
   * once it was allowed (it started before, so its write list lacked it).
   * Their agents are restarted for it even over background work.
   */
  askedBy: cappedList(z.string(), { max: ASKERS_MAX }),
  reason: z.string(),
  /** When the user allowed it, ISO. */
  at: z.string(),
});
export type AlwaysFolder = z.infer<typeof AlwaysFolderSchema>;

/** A folder one agent may write for a while. */
const FolderWindowSchema = z.strictObject({
  grantId: z.string(),
  path: z.string().startsWith("/"),
  conversationId: z.string(),
  /** ISO. */
  expiresAt: z.string(),
  /**
   * Not a grant: the agent asked for a folder already allowed for good, and
   * waits to be restarted with it. Opens nothing by itself, so it ends with
   * the folder's own entry.
   */
  held: z.boolean().optional(),
  /** The user closed it: grants nothing, and its agent is restarted without it even over background work. Kept for a day (`expiresAt` moves). */
  closedByUser: z.boolean().optional(),
});
export type FolderWindow = z.infer<typeof FolderWindowSchema>;

/** One instance's record. */
export const FolderGrantsSchema = z.strictObject({
  always: cappedList(AlwaysFolderSchema, { max: ALWAYS_FOLDERS_MAX }),
  windows: cappedList(FolderWindowSchema, { max: WINDOWS_MAX }),
});
export type FolderGrants = z.infer<typeof FolderGrantsSchema>;

export const NO_FOLDER_GRANTS: FolderGrants = { always: [], windows: [] };

/** One granted folder on an agent's write list. */
export interface GrantedFolder {
  path: string;
  /** This conversation asked for it itself (its own window, or an "Always allow" answering it). */
  asked: boolean;
}

/** `askedBy` with `id` as its latest asker. */
export function withAsker(askedBy: readonly string[], id: string): string[] {
  return [...askedBy.filter((other) => other !== id), id].slice(-ASKERS_MAX);
}

/**
 * `record` with `folder` allowed for good. The latest answer for a path
 * replaces an earlier one, whose askers stay: one may still be waiting for
 * its restart.
 */
export function withAlways(
  record: FolderGrants,
  folder: Omit<AlwaysFolder, "askedBy">,
): FolderGrants {
  const before = record.always.find((f) => f.path === folder.path);
  return {
    ...record,
    always: [
      ...record.always.filter((f) => f.path !== folder.path),
      {
        ...folder,
        askedBy: withAsker(before?.askedBy ?? [], folder.conversationId),
      },
    ],
  };
}

/** The folders of `conversationId`'s windows the user closed before their end. */
export function closedByUserFor(
  records: readonly FolderGrants[],
  conversationId: string,
): string[] {
  return records
    .flatMap((r) => r.windows)
    .filter(
      (w) => w.closedByUser === true && w.conversationId === conversationId,
    )
    .map((w) => w.path);
}

/**
 * What `conversationId` may write now: every always-allowed folder of
 * `records`, and its own windows still open. One entry per path, sorted.
 */
export function foldersFor(
  records: readonly FolderGrants[],
  conversationId: string,
  now: number,
): GrantedFolder[] {
  const asked = new Map<string, boolean>();
  const add = (path: string, own: boolean) =>
    asked.set(path, own || asked.get(path) === true);
  for (const r of records) {
    for (const f of r.always) add(f.path, f.askedBy.includes(conversationId));
  }
  for (const w of records.flatMap((r) => r.windows)) {
    if (w.closedByUser === true) continue;
    if (w.conversationId !== conversationId || Date.parse(w.expiresAt) <= now)
      continue;
    if (w.held !== true || asked.has(w.path)) add(w.path, true);
  }
  return [...asked]
    .map(([path, own]) => ({ path, asked: own }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}
