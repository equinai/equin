import type { Mount } from "@plugins/infra/plugins/paths/plugins/data-files/core";
import { createSemaphore } from "@plugins/packages/plugins/semaphore/core";
import { createCoalescer } from "@plugins/packages/plugins/coalesce/core";
import { nonTokenNamesOf, type PrototypeMeta } from "../../core";
import {
  isPrototypeDirName,
  listingKey,
  listPrototypeDirNames,
  readFolderListing,
  type FolderListing,
} from "../../shared/folder-listing";
import {
  metaOf,
  scanPrototype,
  type ReadableScan,
  type ScannedPrototype,
} from "../../shared/list-metas";
import {
  decodeKeptListings,
  encodeKeptListings,
} from "../../shared/kept-listings";
import {
  decodeKeptScans,
  encodeKeptScans,
  type KeptScan,
  type KeptScans,
} from "../../shared/kept-scans";
import type { KeptScansStore } from "./kept-scans-store";

// The prototypes tree as the server holds it: one record per folder, moved by
// the watch and nothing else. The gallery list is composed from the records —
// no file system call — so reading it costs the same however often it is read,
// and an edit costs a re-read of the one folder it touched.
//
// Why records rather than re-listing on each read: a list read used to stat and
// list every folder (~570 calls for 132 prototypes, one after another), which
// on a host whose stats stall took 5–24 s, held a read-admission slot the whole
// time, and left other tabs' subscriptions unanswered behind it. The watch
// already names the folders that moved; the records are what it moves.
//
// Why the scans are kept across restarts (`shared/kept-scans.ts`, through the
// `PrototypeKeptScans` store): the records are the process's, so every restart
// used to read and validate every folder's bytes again in its first list
// (~620 files, 22 MB on main, 2026-12-18: 2–8 s of I/O queued behind the
// restart's own). A scan is a function of its folder's listing and of the
// scanning code, so the first load takes the kept scan of every folder whose
// listing key still matches, and reads only the folders that moved since.
//
// Why the listings are kept too, with a journal mark: with the scans alone the
// first load still listed every folder (a stat and a listing each, ~1,100
// file system calls at once for 228 folders) to learn which scans held — 2.8–
// 8.2 s on main's loaded restarts (2026-12-18), as long as the bytes it saved.
// The host's change journal (FSEvents' history on the desktop) names the
// folders that moved since the mark the records were kept at, so the first
// load lists those and takes every other folder's listing as kept. The mark
// moves forward with `checkpoint` (main's `prototypes.checkpoint-records`
// job), so a restart replays minutes of journal, not the previous process's
// whole life. Where the journal cannot vouch, the load lists the whole tree.
//
// Why listings and scans are kept apart (`shared/kept-listings.ts`): they were
// one file per scanning code, so main's first boot on new scanning code had
// only the mark of the worktree that wrote that code — 1.5 days old, 9 s of
// journal to replay (2027-01-01). The mark is now one, and main's.

/** One folder: its listing, and its bytes read once some reader asked. */
interface FolderRecord {
  listing: FolderListing;
  key: string;
  /**
   * The folder read, validated and parsed — on the first list after the record
   * was (re)made, never before (a backend nobody opens the gallery on reads no
   * prototype's bytes). Kept only while readable.
   */
  scanned: Promise<ScannedPrototype> | null;
  /** That scan once read, while readable — what the records keep across restarts. */
  readable: ReadableScan | null;
}

/** What one refresh moved. */
export interface RecordsRefresh {
  /**
   * The prototypes whose files moved — added, removed or edited (signature:
   * every file's size and mtime), by name. Exactly the ones whose `rev`, and so
   * their open frames, change.
   */
  moved: string[];
  /**
   * The prototypes whose meta may have changed: `moved`, one whose subdirs or
   * birth time changed — and every one when a prototype appeared or went, for
   * each meta's problems are judged against its siblings' names. Empty: the
   * list reads as it did.
   */
  metas: string[];
}

/** The folders a refresh re-reads: every one (a rescan, the baseline), or these. */
export type RecordsScope = "all" | ReadonlySet<string>;

/**
 * The records over one tree. The server holds one, over `prototypesFiles`
 * (`watcher.ts`); a test holds its own over a mount.
 */
export class PrototypeRecords {
  /** `null` until the first refresh of `"all"`: nothing to compose from yet. */
  private records: Map<string, FolderRecord> | null = null;
  /**
   * Folder reads at once: a first list after boot reads every folder (~300
   * files), which must not open them all together.
   */
  private readonly reads = createSemaphore(8);
  /** A scan was read since the scans were last kept. */
  private scansUnkept = false;
  /** The mark moved since the listings were last kept. */
  private markUnkept = false;
  /**
   * The journal mark the records hold as of: every folder the journal names
   * nothing for since is as its record says. `null`: no journal on this host
   * (or not loaded).
   */
  private mark: string | null = null;
  /** Bumped by {@link reset}, so a checkpoint planned before it moves nothing. */
  private generation = 0;
  /** One keep at a time; a list that read meanwhile folds into the next. */
  private readonly keeps = createCoalescer({
    name: "prototypes-files.keep-scans",
    rootEntry: "prototypes:keep-scans",
    run: () => this.keep(),
  });

  constructor(
    private readonly mount: Mount,
    private readonly kept: KeptScansStore,
  ) {}

  /** Whether a refresh of `"all"` has completed — what a scoped refresh needs. */
  loaded(): boolean {
    return this.records !== null;
  }

  /** Whether a prototype of this name is in the records. */
  has(name: string): boolean {
    return this.records?.has(name) === true;
  }

  /**
   * Forget everything (the watcher stopped): nothing moves the records any
   * more, so nothing may be composed from them.
   */
  reset(): void {
    this.records = null;
    this.mark = null;
    this.generation += 1;
  }

  /** Every prototype name in the records, sorted. */
  names(): string[] {
    if (this.records === null) throw notLoaded();
    return [...this.records.keys()].sort();
  }

  /**
   * Re-read the listings of `scope`'s folders (a stat and a listing each — no
   * file read) and replace the records whose listing moved. A record whose
   * listing did not move keeps its scan.
   *
   * Callers serialize refreshes (the watcher's coalescer): two at once could
   * each apply an older listing over a newer one.
   */
  async refresh(scope: RecordsScope): Promise<RecordsRefresh> {
    if (scope === "all") return this.refreshAll();
    if (this.records === null) throw notLoaded();
    const records = this.records;
    const names = [...scope].filter(isPrototypeDirName);
    const listings = await Promise.all(
      names.map((name) => readFolderListing(this.mount, name)),
    );
    const before = new Set(records.keys());
    const moved: string[] = [];
    const changed: string[] = [];
    names.forEach((name, i) => {
      const outcome = this.apply(records, name, listings[i] ?? null);
      if (outcome.moved) moved.push(name);
      if (outcome.changed) changed.push(name);
    });
    return { moved, metas: metasOf(before, records, changed) };
  }

  private async refreshAll(): Promise<RecordsRefresh> {
    const previous = this.records;
    const records =
      previous === null
        ? await this.load()
        : await this.listAll(previous, null);
    return this.replace(previous, records);
  }

  /**
   * The first load: the listings a previous process kept, re-listing only the
   * folders the journal names since their mark — or, where the journal cannot
   * vouch, every folder. Each record's scan is the kept one read under the
   * same listing key, whichever way its listing came.
   */
  private async load(): Promise<Map<string, FolderRecord>> {
    // The mark first: every listing below is read after it, so the records
    // hold as of it.
    const [mark, listings, scans] = await Promise.all([
      this.kept.mark(),
      this.readKeptListings(),
      this.readKeptScans(),
    ]);
    const changes =
      mark !== null && listings !== null
        ? await this.kept.changedSince(listings.mark)
        : null;
    let records: Map<string, FolderRecord>;
    if (listings !== null && changes?.kind === "changed") {
      records = new Map();
      for (const [name, listing] of listings.folders) {
        if (!changes.names.has(name))
          records.set(name, seeded(listing, scans?.get(name)));
      }
      const named = [...changes.names].filter(isPrototypeDirName);
      const fresh = await Promise.all(
        named.map((name) => readFolderListing(this.mount, name)),
      );
      named.forEach((name, i) => {
        const listing = fresh[i] ?? null;
        if (listing !== null)
          records.set(name, seeded(listing, scans?.get(name)));
      });
    } else {
      records = await this.listAll(null, scans);
    }
    this.mark = mark;
    // Keep the new mark (after the next list answered): the next restart
    // replays from here.
    if (mark !== null) this.markUnkept = true;
    return records;
  }

  /**
   * Every folder listed: a record whose listing did not move is `previous`'s,
   * a new one seeded with the kept scan its listing was read under.
   */
  private async listAll(
    previous: Map<string, FolderRecord> | null,
    scans: KeptScans | null,
  ): Promise<Map<string, FolderRecord>> {
    const names = await listPrototypeDirNames(this.mount);
    // Every folder at once, not one after another: each is a stat and a
    // listing, and in series each await queues behind whatever else holds the
    // event loop.
    const listings = await Promise.all(
      names.map((name) => readFolderListing(this.mount, name)),
    );
    const records = new Map<string, FolderRecord>();
    names.forEach((name, i) => {
      const listing = listings[i] ?? null;
      if (listing === null) return;
      const known = previous?.get(name);
      if (known?.key === listingKey(listing)) {
        records.set(name, known);
        return;
      }
      records.set(name, seeded(listing, scans?.get(name)));
    });
    return records;
  }

  /** Put `records` in place of `previous`, saying what moved between them. */
  private replace(
    previous: Map<string, FolderRecord> | null,
    records: Map<string, FolderRecord>,
  ): RecordsRefresh {
    const moved: string[] = [];
    const changed: string[] = [];
    for (const [name, record] of records) {
      const known = previous?.get(name);
      if (known?.listing.signature !== record.listing.signature)
        moved.push(name);
      if (known?.key !== record.key) changed.push(name);
    }
    const before = new Set(previous?.keys() ?? []);
    for (const name of before) {
      if (records.has(name)) continue;
      moved.push(name);
      changed.push(name);
    }
    this.records = records;
    return { moved, metas: metasOf(before, records, changed) };
  }

  /** Put one folder's fresh listing (`null`: gone) into `records`. */
  private apply(
    records: Map<string, FolderRecord>,
    name: string,
    listing: FolderListing | null,
  ): { moved: boolean; changed: boolean } {
    const known = records.get(name);
    if (listing === null) {
      if (known === undefined) return { moved: false, changed: false };
      records.delete(name);
      return { moved: true, changed: true };
    }
    const key = listingKey(listing);
    if (known?.key === key) return { moved: false, changed: false };
    records.set(name, { listing, key, scanned: null, readable: null });
    return {
      moved: known?.listing.signature !== listing.signature,
      changed: true,
    };
  }

  /**
   * Every prototype, as the gallery lists it — composed from the records: only
   * a folder whose record was (re)made since the last list has its bytes read.
   * Each folder's references are judged against the names in the records now.
   */
  async list(): Promise<PrototypeMeta[]> {
    // Loading the records is the caller's (the server's list loads them on
    // demand, `ensurePrototypeRecords`): with none, there is nothing to
    // compose from.
    const records = this.records;
    if (records === null) throw notLoaded();
    const names = this.names();
    const nonTokenNames = nonTokenNamesOf(names);
    const scanned = await Promise.all(
      names.map((name) => {
        const record = records.get(name);
        if (record === undefined) throw new Error(`no record for ${name}`);
        return this.scanned(name, record, nonTokenNames);
      }),
    );
    // Keep what this list read, after it answered: nobody waits on it.
    if (this.scansUnkept || this.markUnkept) this.keeps.trigger();
    return scanned.map((s) => metaOf(s, names));
  }

  /**
   * The first half of moving the mark forward: a fresh mark, and the folders
   * the journal names since the records' own — which a refresh of that scope
   * (the caller's, serialized with every other) must re-list before
   * {@link advance} may say the records hold as of the new mark. `null` when
   * this host has no journal for the tree.
   */
  async checkpoint(): Promise<RecordsCheckpoint | null> {
    if (this.records === null) throw notLoaded();
    const generation = this.generation;
    const since = this.mark;
    // Taken before the replay, so the scope covers every change up to it.
    const mark = await this.kept.mark();
    if (mark === null) return null;
    if (since === null) return { mark, scope: "all", generation };
    const changes = await this.kept.changedSince(since);
    return {
      mark,
      generation,
      scope:
        changes.kind === "changed"
          ? new Set([...changes.names].filter(isPrototypeDirName))
          : "all",
    };
  }

  /**
   * The second half: `checkpoint`'s scope was refreshed, so the records hold
   * as of its mark — kept, so the next restart replays from there.
   */
  advance(checkpoint: RecordsCheckpoint): void {
    if (checkpoint.generation !== this.generation || this.records === null)
      return;
    this.mark = checkpoint.mark;
    this.markUnkept = true;
    this.keeps.trigger();
  }

  /** The listings and mark a previous process kept — `null` when none. */
  private async readKeptListings() {
    const encoded = await this.kept.readListings();
    return encoded === null ? null : decodeKeptListings(encoded);
  }

  /** The scans a previous process kept under this code — `null` when none. */
  private async readKeptScans(): Promise<KeptScans | null> {
    const encoded = await this.kept.readScans();
    return encoded === null ? null : decodeKeptScans(encoded);
  }

  /**
   * Keep what moved since the last keep: every record's listing with the mark
   * they hold as of, and every readable scan under its listing key. Each half
   * only when it moved — a checkpoint rewrites no scan.
   */
  private async keep(): Promise<void> {
    const records = this.records;
    if (records === null) return;
    const { mark, markUnkept, scansUnkept } = this;
    this.markUnkept = false;
    this.scansUnkept = false;
    // Encoded before the first await, so both describe the records as of now.
    const listings =
      markUnkept && mark !== null
        ? encodeKeptListings({
            mark,
            folders: new Map(
              [...records].map(([name, r]) => [name, r.listing] as const),
            ),
          })
        : null;
    const scans = scansUnkept ? encodeKeptScans(scansOf(records)) : null;
    try {
      if (listings !== null) await this.kept.writeListings(listings);
      if (scans !== null) await this.kept.writeScans(scans);
    } catch (err) {
      // Still to keep: the next trigger (a list, a checkpoint) writes both.
      this.markUnkept ||= listings !== null;
      this.scansUnkept ||= scans !== null;
      throw err;
    }
  }

  /** `record`'s scan, read now when it has none (or one judged against other non-token names). */
  private scanned(
    name: string,
    record: FolderRecord,
    nonTokenNames: readonly string[],
  ): Promise<ScannedPrototype> {
    const held = record.scanned;
    if (held !== null) {
      return held.then((s) =>
        !s.readable || sameNames(s.scan.nonTokenNames, nonTokenNames)
          ? s
          : this.rescan(name, record, nonTokenNames),
      );
    }
    return this.rescan(name, record, nonTokenNames);
  }

  private rescan(
    name: string,
    record: FolderRecord,
    nonTokenNames: readonly string[],
  ): Promise<ScannedPrototype> {
    // An unreadable folder's error is the moment's, and so is a failed read:
    // neither is kept, so the next list reads the folder again.
    const read: Promise<ScannedPrototype> = this.reads
      .run(() => scanPrototype(this.mount, name, record.listing, nonTokenNames))
      .then(
        (s) => {
          if (record.scanned === read) {
            if (s.readable) {
              record.readable = s;
              this.scansUnkept = true;
            } else {
              record.scanned = null;
              record.readable = null;
            }
          }
          return s;
        },
        (err: unknown) => {
          if (record.scanned === read) {
            record.scanned = null;
            record.readable = null;
          }
          throw err;
        },
      );
    record.scanned = read;
    return read;
  }
}

/** A checkpoint planned: the mark it moves to, once its scope is refreshed. */
export interface RecordsCheckpoint {
  mark: string;
  scope: RecordsScope;
  generation: number;
}

/** Every readable scan of `records`, under the listing key it was read for. */
function scansOf(records: ReadonlyMap<string, FolderRecord>): KeptScans {
  const scans = new Map<string, KeptScan>();
  for (const [name, { key, readable }] of records)
    if (readable !== null) scans.set(name, { key, scanned: readable });
  return scans;
}

/** A record for `listing`, its scan seeded from `kept` when read under the same key. */
function seeded(
  listing: FolderListing,
  kept: KeptScan | undefined,
): FolderRecord {
  const key = listingKey(listing);
  const seed = kept?.key === key ? kept.scanned : null;
  return {
    listing,
    key,
    scanned: seed === null ? null : Promise.resolve(seed),
    readable: seed,
  };
}

/**
 * The prototypes whose meta a refresh may have changed: the ones whose own
 * record did (`changed`), or all of them — gone ones included — when the set
 * of names moved, since each meta's problems name its siblings.
 */
function metasOf(
  before: ReadonlySet<string>,
  records: ReadonlyMap<string, FolderRecord>,
  changed: readonly string[],
): string[] {
  const sameSet =
    before.size === records.size &&
    [...before].every((name) => records.has(name));
  return sameSet ? [...changed] : [...new Set([...before, ...records.keys()])];
}

function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, i) => name === b[i]);
}

function notLoaded(): Error {
  return new Error(
    "the prototypes records are read before their first refresh of the whole tree — load them first (the server's ensurePrototypeRecords)",
  );
}
