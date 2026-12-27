import {
  unreachableFailureIn,
  type UnreachableFailure,
} from "@plugins/packages/plugins/unreachable/core";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { parsed } from "@plugins/database/plugins/sql-projection/server";
import { writeAtomically, type Db } from "@plugins/database/server";
import { NonRetryableError } from "@plugins/infra/plugins/jobs/server";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import {
  canonicalizeFilter,
  decodeFilter,
  encodeFilter,
  matchesFilter,
  type Filter,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { readingKeySql } from "@plugins/network/plugins/live/plugins/filter/server";
import type {
  LiveCutKey,
  LiveSourceRead,
  LiveWhereOf,
} from "@plugins/network/plugins/live/core";
import { ResourceRefusal } from "@plugins/network/plugins/live/plugins/resource-protocol/core";
import { createKeyedMutex } from "@plugins/packages/plugins/keyed-mutex/core";
import { createKeyedCoalescer } from "@plugins/packages/plugins/coalesce/core";
import { createInflight } from "@plugins/packages/plugins/inflight/core";
import { SubjectError } from "@plugins/packages/plugins/error-subject/core";
import {
  beginWait,
  runTracked,
} from "@plugins/infra/plugins/runtime-profiler/core";
import {
  changeCursor,
  MAIL_QUERY_COLUMNS,
  MailNotConnectedError,
  MailUnreachableError,
  providerQuery,
  messageId as toMessageId,
  MailRefusedError,
  threadIdKind,
  type AttachmentMeta,
  type AttachmentRef,
  type ChangeCursor,
  type ConnectedMailAccount,
  type Mailbox,
  type MailboxId,
  type MailCallOptions,
  type MailCallPriority,
  type MailProvider,
  type MailProviderDefinition,
  type MailQuery,
  type MailThreadDeletion,
  type MailThreadRelabel,
  type MailWriteTarget,
  type MessageId,
  type ThreadContent,
  type ThreadId,
  type ThreadSummary,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import {
  MAIL_DERIVED_COLUMNS,
  compareMailThreadPlaces,
  type MailThreadPlace,
  type MailDerivedRow,
  type MailLabelChange,
  type MailMailboxRow,
  type MailThreadRow,
  type MailThreadsRefusal,
  type MailCoverage,
  type MailCorrespondents,
} from "../../core";
import { correspondents as readCorrespondents } from "./correspondents";
import type { MailFoldRule, MailLearnedBy, MailRowDeriver } from "./derivers";
import {
  _mailAccounts,
  _mailMailboxes,
  _mailQueries,
  _mailQueryMembers,
  _mailThreadBodies,
  _mailThreadEnrichments,
  _mailThreads,
  type MailSettles,
} from "./tables";
import {
  enricherWants,
  hasFiles,
  requiredSettles,
  type MailEnricher,
} from "./enrichment";
import {
  loadSummary,
  sameSummary,
  storedSchemaCurrent,
  storeSummary,
  type StoredSummary,
} from "./stored-summary";
import {
  contentBytes,
  loadContent,
  storeContent,
  storedContentCurrent,
} from "./stored-content";
import {
  bodyAnswers,
  MAIL_BODY_BUDGET_BYTES,
  MAIL_SUMMARY_CAP,
  readerContent,
} from "./bodies";
import {
  applyMailOp,
  mailInboxView,
  mailOpLocked,
  mailOpMoves,
  type mailThreads,
  undoMailOp,
  type MailAccountStatus,
  type MailOpApplied,
  type MailOpUndo,
  type MailThreadEnrichmentState,
  type MailThreadOp,
} from "../../core";

// The Mail cache's engine (design §3–4). It answers any DataView window of
// `mail.threads` from per-query COVERAGE, filling it from the provider on
// demand — never a mirror of the mailbox:
//
// - A query is one compiled filter. Its members are the threads with a
//   matching message, each at its LATEST matching message (`at`), the order a
//   date-sorted thread list pages in. Coverage says how far down the order
//   the members are complete: every thread with a matching message dated
//   after `floorAt` (all of them once `exhausted`).
// - A window inside coverage is answered from Postgres alone. One past it is
//   FILLED: the provider's message list (newest first, by its own clock) is
//   read from the coverage's cut down, each hit placed by its message's date
//   from the thread's summary — fetched only when not cached, stale, or
//   missing that message (a new one) — and the floor moved to where the last
//   placed message is LISTED (the provider's `listedAt`, never its date) plus
//   the provider's declared `listOrderSlackMs`, so a message listed far out
//   of date order (delivered late) never hides the mail listed after it.
// - Freshness: summaries are current at the account's change cursor. After a
//   read, a background catch-up reads the provider's changes since it,
//   re-reads the changed threads and re-checks every locally maintained
//   query per message (§4); a provider-evaluated query a change may have
//   moved is unverified, and its next read answers from the cache and
//   re-lists it in the background, notifying when anything moved.
// - Not answerable is typed (`refuse`): not connected, offline with the
//   window not covered, a filter rule the provider cannot run. Never an
//   empty list.

/** The query columns the cache holds exactly per message (`MessageFacts`): a query over them alone is kept by the cache itself. */
const LOCAL_COLUMNS: ReadonlySet<string> = new Set([
  "mailboxes",
  "unread",
  "starred",
]);
/** Messages asked of the provider per list call (Gmail: 5 units whatever the size). */
const LIST_PAGE = 100;
/** At most this many threads' summaries are resolved per step of a fill. */
const SUMMARY_BATCH_MAX = 50;
/** Threads a fill step reads past the rows it lacks: the slack's margin. */
const SLACK_EXTRA_THREADS = 2;
/**
 * Fills a window read runs before it gives up loudly: more than one only when
 * members left the query's coverage between a fill and its answer (the
 * summary cap's cut, a triage op, a sync step).
 */
const FILL_ROUNDS_MAX = 5;
/** Past this many changed threads in one catch-up, cached ones are marked stale (re-read when listed) instead of re-read now. */
const CATCH_UP_REFETCH_MAX = 200;
/** Past this many changed threads not cached, the queries are re-listed instead (unverified). */
const CATCH_UP_NEW_MAX = 50;
/** A thread's `last_used_at` is written at most this often. */
const USED_TOUCH_MS = 60 * 60 * 1000;
/**
 * A summary fetched or used this recently is never evicted by the cap: one
 * shown in the last 10 minutes (its `last_used_at` is written at most every
 * {@link USED_TOUCH_MS}, so that much older again), or fetched in the last 10.
 */
const SUMMARY_EVICT_GRACE_MS = USED_TOUCH_MS + 10 * 60 * 1000;
/** Summaries evicted per statement of a cap sweep. */
const SUMMARY_EVICT_BATCH = 1_000;
/** Threads either side of the one being read whose bodies are prefetched. */
const PREFETCH_NEIGHBOURS = 3;
/** The Inbox's first page, whose unread threads' bodies are prefetched. */
const PREFETCH_INBOX_PAGE = 25;
/**
 * A residual window reads its range in chunks of this many times its limit
 * (at least {@link RESIDUAL_CHUNK_MIN}): most members of a bundle's base
 * query (the Inbox) are in other bundles.
 */
const RESIDUAL_CHUNK_FACTOR = 4;
/**
 * How far above a query's floor a residual candidate's message still counts
 * as possibly below it (`candidateBelowFloor`): wider than any provider's
 * list-order slack (Gmail: 3 min), so a skewed message is never left out.
 */
const CANDIDATE_FLOOR_MARGIN_MS = 5 * 60 * 1000;
/** Candidate summaries `candidateBelowFloor` reads per statement. */
const CANDIDATE_SCAN_PAGE = 200;
const RESIDUAL_CHUNK_MIN = 100;
/** Threads shown and still to enrich, kept per account (most recently shown first). */
const ENRICH_WANTED_MAX = 200;
/** Thread versions an enrichment run read and could not enrich, remembered so they are not read again. */
const ENRICH_TRIED_MAX = 2_000;

/**
 * Why a thread cannot be read: `gone` (deleted at the provider, or no such
 * thread), `not-connected` (the account needs reconnecting), or
 * `offline-not-cached` (the provider cannot be reached and the cache holds
 * no current body for it). The reader's value refuses with the reason.
 */
export class MailThreadUnavailableError extends Error {
  override name = "MailThreadUnavailableError";
  constructor(
    readonly reason:
      "gone" | "not-connected" | "provider-not-chosen" | "offline-not-cached",
    message: string,
  ) {
    super(message);
  }
}

/**
 * One thread as the reader reads it: its summary (current at the account's
 * change cursor) and its content, the summary's per-message facts over it.
 */
export type MailThreadRead = {
  summary: ThreadSummary;
  content: ThreadContent;
};

/** One attachment's description and bytes, from the provider. */
export type MailAttachmentRead = { meta: AttachmentMeta; bytes: Uint8Array };

export type MailCacheDeps = {
  db: Db;
  /**
   * The provider kinds this app registers, and the one chosen in Settings →
   * Config → Mail account (`chosen`, null: automatic). The account's
   * provider is resolved from them (`resolveProvider`), never from how many
   * are registered: a composition may ship several (a demo's local mailbox
   * beside Gmail).
   */
  providers: () => {
    all: readonly MailProviderDefinition[];
    chosen: string | null;
  };
  refuse: (code: MailThreadsRefusal, message: string) => Error;
  /** Every subscribed `mail.threads` window re-reads (`ids`: the threads that changed, for the by-id tuples). */
  notifyThreads: (ids?: readonly string[]) => void;
  /** Every subscribed `mail.mailboxes` tuple re-reads. */
  notifyMailboxes: () => void;
  /** `mail.account-status` re-reads (a sync step ended, the tick started or stopped). */
  notifyStatus: () => void;
  /**
   * `mail.coverage` re-reads (`coverage`): a fill committed a step, or a
   * thread change may have moved a query's members. Absent: nobody reads it.
   */
  notifyCoverage?: () => void;
  /** How changes reach the cache now for the account's provider (the fallback tick, and whether it runs). */
  changeSignal: (
    definition: MailProviderDefinition,
  ) => Extract<MailAccountStatus, { kind: "account" }>["changeSignal"];
  /**
   * A background run's failure that is not "offline", or a thread whose
   * content and summary keep disagreeing (`noteMismatch`): surfaced, never
   * dropped.
   */
  onBackgroundError: (what: string, err: unknown) => void;
  /** The stored bodies' byte budget, read per store (default {@link MAIL_BODY_BUDGET_BYTES}). */
  bodyBudgetBytes?: () => number;
  /** The cached thread summaries' cap, read per sweep (default {@link MAIL_SUMMARY_CAP}). */
  summaryCap?: () => number;
  /**
   * Body prefetch (design §3), through the provider's speculative priority:
   * at most `perRun()` bodies a run (read per run; 0: none), a run after each
   * window read, thread open and sync step that moved mail. Absent: no
   * prefetch (tests that count provider calls).
   */
  prefetch?: { perRun: () => number };
  /**
   * The registered thread enrichers (`MailEnrichers.Enricher`), read per
   * use. Each shown thread one of them wants is read in full once (from the
   * stored body, else fetched at speculative priority into the body store)
   * and its results kept. Absent: no enrichment (tests that count provider
   * calls) — every row reads as enriched.
   */
  enrichers?: () => readonly MailEnricher[];
  /**
   * The registered row derivers (`MailRowDerivers.Deriver`), read per use:
   * each hears every summary the cache writes and answers the derived
   * columns (bundle, needs you, sorting) of the rows it shows. Absent: none —
   * every derived column reads null.
   */
  derivers?: () => readonly MailRowDeriver[];
  /**
   * The Inbox's fold rule (`MailRowDerivers.Fold`), read per use: the `fold`
   * column of every derived row. Absent or null: none — `fold` reads null.
   */
  foldRule?: () => MailFoldRule | null;
  /**
   * `mail.thread-enrichment` re-reads these threads' tuples: where each
   * stands in the enrichment queue moved (picked, read, dropped).
   */
  notifyEnrichment?: (ids: readonly string[]) => void;
  /**
   * Hands a triage op to the durable queue (`mail.apply-op`), which calls
   * `applyAtProvider` with it — after the cache already holds its prediction.
   */
  enqueueOp: (job: MailOpJob) => Promise<void>;
};

/** The account mail is written from, and its provider (`mailCache.sender()`). */
export type MailSender = {
  accountId: string;
  address: string;
  provider: MailProvider;
};

/** A triage op as the durable job carries it: the account, the op, what it acts on. */
export type MailOpJob = {
  accountId: string;
  /** The op's own id: what its pending entry is dropped by once it lands. */
  opId: string;
  op: MailThreadOp;
  targets: { thread: string; messages: string[] }[];
};

/** A decoded `mail.threads` window (the live API's LiveDecodedQuery, the fields the cache reads). */
/** What `mailCache.count` answers: the exact count, or `none` while the cache holds no account. */
export type MailThreadsCount = { kind: "count"; n: number } | { kind: "none" };

export type MailWindowQuery = {
  limit: number;
  where: Filter | undefined;
  after?: LiveCutKey;
  until?: LiveCutKey;
};

type Account = {
  id: string;
  definition: MailProviderDefinition;
  provider: MailProvider;
  cursor: ChangeCursor;
};

type QueryRow = typeof _mailQueries.$inferSelect;

/** One fold value of a query (`foldsOf`): its members newest first (the head is the first), unread count and first senders. */
type FoldEntry = {
  members: { id: string; at: Date }[];
  unread: number;
  senders: ThreadSummary["participants"][number][];
};

/** A query's fold table (`foldsOf`). */
type QueryFolds = { byValue: Map<string, FoldEntry>; more: boolean };

/** Postgres' foreign_key_violation (23503), on the error or its cause (drizzle wraps). */
function isForeignKeyViolation(err: unknown): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "23503") return true;
  }
  return false;
}

/** Whether `a` comes before `b` in a window's order ({@link compareMailThreadPlaces}). */
function precedes(a: MailThreadPlace, b: MailThreadPlace): boolean {
  return compareMailThreadPlaces(a, b) < 0;
}

/** A cut key `[at ISO text, thread id]`, decoded. */
function cutOf(key: LiveCutKey): { at: Date; id: string } {
  const [at, id] = key;
  if (at === null || at === undefined || id === null || id === undefined) {
    throw new Error(
      `mail.threads: a cut has no date or id: ${JSON.stringify(key)}`,
    );
  }
  return { at: new Date(at), id };
}

const collateC = (col: unknown) => sql`${col} collate "C"`;

/** Every clause of a canonical filter. */
function clausesOf(f: Filter): { column: string; op: string }[] {
  if ("and" in f) return f.and.flatMap(clausesOf);
  if ("or" in f) return f.or.flatMap(clausesOf);
  return [f as { column: string; op: string }];
}

/** The per-message row a locally maintained query is re-checked on. */
function messageRow(m: ThreadSummary["messages"][number]) {
  return { mailboxes: m.mailboxes, unread: m.unread, starred: m.starred };
}

/**
 * Where a thread sits in a locally maintained query: its latest message
 * matching the WHOLE filter (the query is per message), or null when none
 * does. Never evaluated over the thread's unions.
 */
export function localMatchAt(
  s: ThreadSummary,
  filter: Filter | undefined,
): Date | null {
  let at: number | null = null;
  for (const m of s.messages) {
    if (
      filter === undefined ||
      matchesFilter(messageRow(m) as never, filter as never, MAIL_QUERY_COLUMNS)
    ) {
      at = Math.max(at ?? -Infinity, m.date.getTime());
    }
  }
  return at === null ? null : new Date(at);
}

/**
 * How far down its query's coverage a member placed at `at` reaches: the
 * later of `at` and where the provider lists its message (`listedAt`). A
 * coverage floor counts on the list's own clock (a fill reads the list in
 * that order), so a thread whose position is above the floor was listed
 * above it, and no fill lists it again: it stays a member, shown once the
 * floor passes its date. Mail a list server delivered hours after its date
 * (main, 2026-12-03: "KDE Plasma 6.8 Beta 2", dated 13:20, listed above the
 * 13:26–19:08 mail) is the case: by `at` alone it would be dropped or never
 * claimed and stay out of the Inbox for good.
 *
 * Reads every message dated at or before `at` (the one `at` was taken from
 * is among them; which one matched a provider-evaluated query is not known
 * here): over the true position, never under — a member it keeps that a fill
 * would list again is placed again, harmlessly.
 */
function memberPosition(
  definition: MailProviderDefinition,
  messages: readonly MessageStamp[],
  at: Date,
): number {
  let pos = at.getTime();
  for (const m of messages) {
    if (m.date.getTime() > at.getTime()) continue;
    pos = Math.max(pos, definition.listedAt(m).getTime());
  }
  return pos;
}

/**
 * Whether a query's coverage claims a thread placed at `at`: everything once
 * exhausted, else a thread positioned above the floor (`memberPosition`).
 */
function covers(
  definition: MailProviderDefinition,
  q: { exhausted: boolean; floorAt: Date | null },
  messages: readonly MessageStamp[],
  at: Date,
): boolean {
  if (q.exhausted) return true;
  return (
    q.floorAt !== null &&
    memberPosition(definition, messages, at) > q.floorAt.getTime()
  );
}

/** What `memberPosition` reads of a message: its id and date. */
type MessageStamp = { id: MessageId; date: Date };

/**
 * A stored summary's messages as `MessageStamp`s, read in SQL: the summary
 * cap's cut judges every member below its new floor, and reads only these
 * (never the whole summary) for each.
 */
const messageStamps = (summary: typeof _mailThreads.summary) =>
  sql`(select coalesce(jsonb_agg(jsonb_build_object('id', m->'id', 'date', m->'date')), '[]'::jsonb) from jsonb_array_elements(${summary}->'messages') m)`.mapWith(
    parsed(
      z.array(
        z.object({
          id: z.string().transform((id) => toMessageId(id)),
          date: z.iso.datetime({ offset: true }).transform((d) => new Date(d)),
        }),
      ),
      "mail_threads.summary messages (id, date)",
    ),
  );

/** What a row shows of its thread's enrichments: each enricher's `row` columns. */
type RowEnrichment = {
  enriched: boolean;
  settles: MailSettles;
  columns: Partial<MailThreadRow>;
};

const NOT_ENRICHED: RowEnrichment = {
  enriched: true,
  settles: {},
  columns: {},
};

/** A thread no deriver answers (sorting off, or none registered). */
const NOT_DERIVED: MailDerivedRow = {
  bundle: null,
  needsYou: null,
  sortState: null,
  kind: null,
  when: null,
  fact: null,
  locked: null,
  pinned: null,
  parcel: null,
  trip: null,
  fold: null,
  foldHead: null,
  foldSummary: null,
  unsubscribe: null,
  held: false,
};

/** The derived columns the cache answers itself — never a deriver. */
const CACHE_DERIVED: ReadonlySet<string> = new Set([
  "fold",
  "foldHead",
  "foldSummary",
]);

/** Whether a filter names `column`. */
function namesColumn(f: Filter | undefined, column: string): boolean {
  return f !== undefined && clausesOf(f).some((c) => c.column === column);
}

/**
 * Whether a residual is a fold's: it names `fold` or `foldHead`, which hold
 * over the base query's processed members (`foldsOf`) — never answered from
 * a deriver's candidates (which can sit below the query's coverage), and a
 * change to any member may move its fold's head (`touched`: reached).
 */
function namesFold(residual: Filter | undefined): boolean {
  return namesColumn(residual, "fold") || namesColumn(residual, "foldHead");
}

/**
 * Threads a fold table reads per statement (`foldsOf`): the query's members,
 * newest first, in chunks.
 */
const FOLD_SCAN_CHUNK = 500;

/** Threads one `apply` takes at most (`applyMailThreadOp`'s own bound): a fold's op runs in batches of it. */
const APPLY_BATCH_MAX = 1_000;

/** Every column the cache answers itself: the provider's query columns and the derived ones. */
const MAIL_THREAD_COLUMNS = { ...MAIL_QUERY_COLUMNS, ...MAIL_DERIVED_COLUMNS };

const DERIVED_COLUMN_NAMES: ReadonlySet<string> = new Set(
  Object.keys(MAIL_DERIVED_COLUMNS),
);

/** A window's filter, canonical over every column the cache answers, split (`splitWhere`). */
function splitWindowWhere(w: MailWindowQuery): ReturnType<typeof splitWhere> {
  return splitWhere(
    canonicalizeFilter(w.where as Filter, MAIL_THREAD_COLUMNS) as
      Filter | undefined,
  );
}

/**
 * A window's filter split in two (Mail v2 design §3): the PROVIDER part over
 * the query columns, compiled and covered as ever, and the LOCAL residual
 * over the derived columns, checked per row over the provider part's
 * members (`matchesFilter`). The split is over the root's conjunction: each
 * conjunct is wholly one or the other. A conjunct mixing both (an `or` of a
 * provider rule and a derived one) has no split: `mixed`, refused.
 */
export function splitWhere(f: Filter | undefined):
  | {
      kind: "split";
      provider: Filter | undefined;
      residual: Filter | undefined;
    }
  | { kind: "mixed"; columns: string[] } {
  if (f === undefined)
    return { kind: "split", provider: undefined, residual: undefined };
  const parts = "and" in f ? f.and : [f];
  const provider: Filter[] = [];
  const residual: Filter[] = [];
  for (const part of parts) {
    const cols = clausesOf(part).map((c) => c.column);
    const derived = cols.filter((c) => DERIVED_COLUMN_NAMES.has(c));
    if (derived.length === 0) provider.push(part);
    else if (derived.length === cols.length) residual.push(part);
    else return { kind: "mixed", columns: [...new Set(cols)] };
  }
  const join = (xs: Filter[]): Filter | undefined =>
    xs.length === 0 ? undefined : xs.length === 1 ? xs[0] : { and: xs };
  return { kind: "split", provider: join(provider), residual: join(residual) };
}

/** A provider part's columns the cache cannot decide from a summary (provider-evaluated). */
function providerOnlyColumns(provider: Filter | undefined): string[] {
  return provider === undefined
    ? []
    : [
        ...new Set(
          clausesOf(provider)
            .map((c) => c.column)
            .filter((c) => !LOCAL_COLUMNS.has(c)),
        ),
      ];
}

/**
 * Whether a split filter may be answered from its residual's candidates
 * (`candidateRows`): a residual, over a provider part the cache decides from
 * summaries alone (mailboxes, unread, starred — or none). Whether a deriver
 * names the candidates is the engine's to ask.
 */
function candidateAnswerable(split: {
  provider: Filter | undefined;
  residual: Filter | undefined;
}): boolean {
  return (
    split.residual !== undefined &&
    !namesFold(split.residual) &&
    providerOnlyColumns(split.provider).length === 0
  );
}

/**
 * A cached summary to re-read before it is relied on for what the contract
 * added since its schema (a fill placing its messages — where new ids reach
 * the derivers — and a thread opened, and the enrichment run before it reads
 * a thread in full): marked stale, or stored by an older summary schema.
 * Prefetch reads only its message ids, which an older schema holds exactly:
 * it tests `stale` alone.
 */
function isStale(r: { stale: boolean; summary: StoredSummary }): boolean {
  return r.stale || !storedSchemaCurrent(r.summary);
}

/** The summary's message ids, oldest first: what an enrichment (and a body) is current for. */
function messageIdsOf(s: ThreadSummary): string[] {
  return s.messages.map((m) => m.id as string);
}

/**
 * A cached summary with a relabel laid over it: each named message's
 * mailboxes and flags as the provider now has them, the thread's unions
 * (mailboxes, unread, starred) re-derived, its version the provider's.
 * Nothing else moves with a label: no message is added, removed or made a
 * draft (the provider reports those as re-reads).
 */
export function relabelSummary(
  s: ThreadSummary,
  r: MailThreadRelabel,
): ThreadSummary {
  const by = new Map(r.messages.map((m) => [m.id as string, m]));
  const messages = s.messages.map((m) => {
    const next = by.get(m.id);
    return next === undefined
      ? m
      : {
          ...m,
          mailboxes: next.mailboxes,
          unread: next.unread,
          starred: next.starred,
        };
  });
  return {
    ...s,
    version: r.version,
    messages,
    mailboxes: [...new Set(messages.flatMap((m) => m.mailboxes))].sort(),
    unread: messages.some((m) => m.unread),
    starred: messages.some((m) => m.starred),
  };
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function rowOf(
  s: ThreadSummary,
  date: Date,
  e: RowEnrichment = NOT_ENRICHED,
  d: MailDerivedRow = NOT_DERIVED,
): MailThreadRow {
  return {
    id: s.id,
    subject: s.subject,
    from: s.participants.map((p) => p.name ?? p.address).join(", "),
    to: s.recipients.map((p) => p.name ?? p.address).join(", "),
    date,
    mailboxes: [...s.mailboxes],
    unread: s.unread,
    starred: s.starred,
    hasAttachment: e.settles.hasAttachment ?? s.hasAttachments,
    query: null,
    snippet: s.snippet,
    participants: s.participants,
    recipients: s.recipients,
    lastMessageAt: s.lastMessageAt,
    messageCount: s.messageCount,
    hasDraft: s.hasDraft,
    // Absent until an enricher's `row` answers them (none registered: none).
    attachments: [],
    attachmentCount: 0,
    enriched: e.enriched,
    ...e.columns,
    bundle: d.bundle,
    needsYou: d.needsYou,
    sortState: d.sortState,
    kind: d.kind,
    when: d.when,
    fact: d.fact,
    locked: d.locked,
    pinned: d.pinned,
    parcel: d.parcel,
    trip: d.trip,
    fold: d.fold,
    foldHead: d.foldHead,
    foldSummary: d.foldSummary,
    unsubscribe: d.unsubscribe,
  } as MailThreadRow;
}

function mailboxOfRow(r: typeof _mailMailboxes.$inferSelect): Mailbox {
  return {
    id: r.mailboxId as MailboxId,
    name: r.name,
    role: r.role as Mailbox["role"],
    kind: r.kind as Mailbox["kind"],
    parentId: r.parentId as MailboxId | null,
    counts:
      r.threadsTotal === null || r.threadsUnread === null
        ? null
        : { threads: r.threadsTotal, unread: r.threadsUnread },
    color: r.color,
  };
}

export function createMailCache(deps: MailCacheDeps) {
  const { db } = deps;
  /**
   * A query's COVERAGE lock: held while its coverage (floor, exhausted,
   * members, verified cursor) is read to answer a window or written — by a
   * fill's batch, a re-list, a catch-up or the summary cap — and only for
   * that database work, never across a provider call. A provider call can
   * wait a minute on Gmail's quota; under this lock every read of the query
   * waited with it, a person's already-covered Inbox pages included (15 s ×5
   * on main, 2026-12-02 16:30 UTC, report-1795721325-z5j6zz, behind a
   * foreground fill's 14 s `gmail-quota` wait).
   */
  const queryMutex = createKeyedMutex("mail-cache-query");
  /**
   * A query's FILL lock: held across a fill's provider calls, so two reads
   * short of the same coverage never list it twice. Only a read that needs a
   * fill takes it, and it needs the rows that fill is fetching anyway; a read
   * the coverage answers never waits on it. Each batch the fill places is
   * committed under `queryMutex`.
   */
  const fillMutex = createKeyedMutex("mail-cache-fill");
  const accountMutex = createKeyedMutex("mail-cache-account");
  /** `accountMutex`'s key for making an account row (never an account id). */
  const ACCOUNT_REPLACE_KEY = "\0replace";
  const fg: MailCallOptions = { priority: "foreground" };
  const bg: MailCallOptions = { priority: "background" };
  /** Prefetch: below upkeep, so a sync step never waits behind a body nobody may open. */
  const speculative: MailCallOptions = { priority: "speculative" };
  /**
   * Bumped by every thread notify (`notifyThreads`): a query's fold table
   * read before it is stale (`foldsOf`).
   */
  let foldGeneration = 0;
  const foldMemo = new Map<
    number,
    { key: string; value: Promise<QueryFolds> }
  >();
  /** Every open window re-reads; the fold tables read before are dropped first. */
  const notifyThreads = (ids?: readonly string[]): void => {
    foldGeneration += 1;
    foldMemo.clear();
    deps.notifyThreads(ids);
    deps.notifyCoverage?.();
  };

  /** The provider's failures as the window's typed refusals; anything else as is. */
  function refused(err: unknown, what: string): Error {
    if (err instanceof MailNotConnectedError) {
      return deps.refuse("not-connected", err.message);
    }
    if (err instanceof MailUnreachableError) {
      return deps.refuse(
        "offline-not-cached",
        `Offline: ${what} is not cached (${err.message})`,
      );
    }
    return err instanceof Error ? err : new Error(String(err));
  }

  /** Runs `fn`, turning the provider's typed failures into refusals. */
  async function orRefuse<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw refused(err, what);
    }
  }

  // ── the account ─────────────────────────────────────────────────────────

  /** The account's provider as last resolved (null before any): what a sync caller reads push by. */
  let current: MailProviderDefinition | null = null;

  /** The providers the account may be on: the chosen one, else every registered one. */
  function eligibleProviders(): readonly MailProviderDefinition[] {
    const { all, chosen } = deps.providers();
    return chosen === null ? all : all.filter((p) => p.id === chosen);
  }

  /**
   * The account row the cache holds among `providers` — at most one: a read
   * resolving an account drops every other (`account()`). No provider call:
   * what the status and a boot preload read.
   */
  async function heldAccountRow(
    providers: readonly MailProviderDefinition[],
  ): Promise<{
    row: typeof _mailAccounts.$inferSelect;
    definition: MailProviderDefinition;
  } | null> {
    if (providers.length === 0) return null;
    const [row] = await db
      .select()
      .from(_mailAccounts)
      .where(
        inArray(
          _mailAccounts.providerId,
          providers.map((p) => p.id),
        ),
      )
      .orderBy(
        sql`${_mailAccounts.syncedAt} desc nulls last`,
        desc(_mailAccounts.createdAt),
      )
      .limit(1);
    if (!row) return null;
    return {
      row,
      definition: providers.find((p) => p.id === row.providerId)!,
    };
  }

  const providerNames = (ps: readonly MailProviderDefinition[]) =>
    ps.map((p) => p.label).join(", ") || "none";

  /**
   * Which registered provider the account is on, and its connection:
   * - chosen in Settings → that one (refused `not-connected` when this app
   *   does not register it);
   * - else the one provider whose account is connected, or cannot be checked
   *   now (offline) — asked of each registered provider, no mail call;
   * - several: the one the cache already holds the account of (the one Mail
   *   was on); none held → refused `provider-not-chosen` (the UI draws the
   *   choice in place);
   * - none: refused `not-connected` with each provider's own sentence.
   */
  async function resolveProvider(): Promise<{
    definition: MailProviderDefinition;
    connection: ConnectedMailAccount;
  }> {
    const { all, chosen } = deps.providers();
    if (chosen !== null) {
      const definition = all.find((p) => p.id === chosen);
      if (definition === undefined) {
        throw deps.refuse(
          "not-connected",
          `Mail is set to read "${chosen}", which this app does not include (it has: ${providerNames(all)}). Choose another in Settings → Config → Mail account.`,
        );
      }
      return { definition, connection: await definition.connectedAccount() };
    }
    if (all.length === 0) {
      throw deps.refuse("not-connected", "This app includes no mail provider.");
    }
    if (all.length === 1) {
      return {
        definition: all[0]!,
        connection: await all[0]!.connectedAccount(),
      };
    }
    const answers = await Promise.all(
      all.map(async (definition) => ({
        definition,
        connection: await definition.connectedAccount(),
      })),
    );
    const usable = answers.filter((a) => a.connection.kind !== "not-connected");
    if (usable.length === 1) return usable[0]!;
    if (usable.length === 0) {
      throw deps.refuse(
        "not-connected",
        answers
          .map((a) =>
            a.connection.kind === "not-connected"
              ? `${a.definition.label}: ${a.connection.message}`
              : a.definition.label,
          )
          .join(" "),
      );
    }
    const held = await heldAccountRow(usable.map((a) => a.definition));
    if (held !== null) {
      return usable.find((a) => a.definition.id === held.definition.id)!;
    }
    throw deps.refuse(
      "provider-not-chosen",
      `Several mail accounts are connected (${providerNames(usable.map((a) => a.definition))}): choose the one Mail reads.`,
    );
  }

  /** The connected account, its row made (a different address than the row's: the cache is someone else's, deleted). */
  async function account(): Promise<Account> {
    const { definition, connection: c } = await resolveProvider();
    current = definition;
    if (c.kind === "not-connected") {
      throw deps.refuse("not-connected", c.message);
    }
    if (c.kind === "unreachable") return offlineAccount(definition, c.message);
    return accountMutex.run(c.accountId, async () => {
      let [row] = await db
        .select()
        .from(_mailAccounts)
        .where(eq(_mailAccounts.id, c.accountId));
      if (
        row &&
        (row.address !== c.address || row.providerId !== definition.id)
      ) {
        await db.delete(_mailAccounts).where(eq(_mailAccounts.id, c.accountId));
        row = undefined;
      }
      if (!row) {
        // One account (v1), kept where an account row is written — the only
        // write that can add a second: any other the cache holds — another
        // provider's, Mail having moved to this one (Settings' choice, or the
        // other one disconnected) — is someone else's mailbox now. Its cache
        // goes with this insert, so the status, the boot preload and an
        // offline read can only ever name this one. Under one lock for every
        // account, so two accounts made at once cannot both survive. (It ran
        // on every read before: 152–226 empty DELETEs per window on main,
        // report-1795994700-dnm0rs.)
        row = await accountMutex.run(ACCOUNT_REPLACE_KEY, async () => {
          const others = await db
            .delete(_mailAccounts)
            .where(ne(_mailAccounts.id, c.accountId))
            .returning({ id: _mailAccounts.id });
          const [made] = await db
            .insert(_mailAccounts)
            .values({
              id: c.accountId,
              providerId: definition.id,
              address: c.address,
              cursor: null,
            })
            .returning();
          if (others.length > 0) {
            notifyThreads();
            deps.notifyMailboxes();
            deps.notifyStatus();
          }
          return made!;
        });
      }
      const provider = definition.open(c.accountId);
      let cursor = row!.cursor;
      if (cursor === null) {
        // Read BEFORE any summary is: every change after it is replayed.
        cursor = await orRefuse("the account", () =>
          provider.currentCursor(fg),
        );
        await db
          .update(_mailAccounts)
          .set({ cursor })
          .where(eq(_mailAccounts.id, c.accountId));
        // A new account's first step, whatever read made it: after a provider
        // switch that is an open window's re-read, which starts none itself.
        catchUps.trigger(c.accountId);
      }
      return {
        id: c.accountId,
        definition,
        provider,
        cursor: changeCursor(cursor),
      };
    });
  }

  /**
   * The connection cannot be checked now (offline): the account the cache
   * holds for this provider, so covered windows still answer — its provider
   * calls fail typed, so an uncovered one is refused `offline-not-cached`.
   * None held (or a cursor never read): nothing to answer from.
   */
  async function offlineAccount(
    definition: MailProviderDefinition,
    message: string,
  ): Promise<Account> {
    const rows = await db
      .select()
      .from(_mailAccounts)
      .where(eq(_mailAccounts.providerId, definition.id));
    const [row] = rows;
    if (rows.length !== 1 || row!.cursor === null) {
      throw deps.refuse(
        "offline-not-cached",
        `Offline: the mail account cannot be checked and nothing is cached (${message})`,
      );
    }
    return {
      id: row!.id,
      definition,
      provider: definition.open(row!.id),
      cursor: changeCursor(row!.cursor),
    };
  }

  // ── mailboxes ───────────────────────────────────────────────────────────

  async function cachedMailboxes(accountId: string): Promise<Mailbox[]> {
    const rows = await db
      .select()
      .from(_mailMailboxes)
      .where(eq(_mailMailboxes.accountId, accountId))
      // `mail.mailboxes`' order: its name field sorts as people read it.
      .orderBy(
        asc(readingKeySql(sql`${_mailMailboxes.name}`)),
        asc(_mailMailboxes.mailboxId),
      );
    return rows.map(mailboxOfRow);
  }

  async function relistMailboxes(a: Account, o: MailCallOptions) {
    const listed = await a.provider.listMailboxes(o);
    await writeAtomically(db, [
      listed.length === 0
        ? null
        : db
            .insert(_mailMailboxes)
            .values(
              listed.map((m) => ({
                accountId: a.id,
                mailboxId: m.id,
                name: m.name,
                role: m.role,
                kind: m.kind,
                parentId: m.parentId,
                threadsTotal: m.counts?.threads ?? null,
                threadsUnread: m.counts?.unread ?? null,
                color: m.color,
              })),
            )
            .onConflictDoUpdate({
              target: [_mailMailboxes.accountId, _mailMailboxes.mailboxId],
              set: {
                name: sql`excluded.name`,
                role: sql`excluded.role`,
                kind: sql`excluded.kind`,
                parentId: sql`excluded.parent_id`,
                threadsTotal: sql`excluded.threads_total`,
                threadsUnread: sql`excluded.threads_unread`,
                color: sql`excluded.color`,
              },
            }),
      db.delete(_mailMailboxes).where(
        listed.length === 0
          ? eq(_mailMailboxes.accountId, a.id)
          : and(
              eq(_mailMailboxes.accountId, a.id),
              notInArray(
                _mailMailboxes.mailboxId,
                listed.map((m) => m.id),
              ),
            ),
      ),
    ]);
    deps.notifyMailboxes();
    return listed;
  }

  /** The account's mailboxes: cached, else listed now. */
  async function mailboxesOf(a: Account): Promise<Mailbox[]> {
    const cached = await cachedMailboxes(a.id);
    if (cached.length > 0) return cached;
    await orRefuse("the mailboxes", () => relistMailboxes(a, fg));
    // Read back from the cache: its query is the one order (reading order).
    return cachedMailboxes(a.id);
  }

  // ── queries ─────────────────────────────────────────────────────────────

  /** The query row of a compiled filter, made on first use; `last_read_at` stamped. */
  async function queryRow(
    a: Account,
    pq: string,
    canonical: Filter | undefined,
  ): Promise<QueryRow> {
    const clauses = canonical === undefined ? [] : clausesOf(canonical);
    const [row] = await db
      .insert(_mailQueries)
      .values({
        accountId: a.id,
        providerQuery: pq,
        filter:
          canonical === undefined
            ? null
            : (encodeFilter(canonical, MAIL_QUERY_COLUMNS) ?? null),
        locallyMaintained: clauses.every((c) => LOCAL_COLUMNS.has(c.column)),
        isSearch: clauses.some((c) => c.column === "query"),
        lastReadAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [_mailQueries.accountId, _mailQueries.providerQuery],
        set: { lastReadAt: new Date() },
      })
      .returning();
    return row!;
  }

  async function queryById(queryId: number): Promise<QueryRow> {
    const [row] = await db
      .select()
      .from(_mailQueries)
      .where(eq(_mailQueries.queryId, queryId));
    if (!row) throw new Error(`mail cache: query ${queryId} is gone`);
    return row;
  }

  /**
   * Of `ids` a provider listing placed in `q`, the ones its members may
   * hold NOW. Every query a listing writes (a fill, a re-list) goes through
   * this, under the query's coverage lock, right before the write.
   *
   * A provider-evaluated query keeps them all: the listing is its truth. A
   * locally maintained query keeps only the threads whose STORED summary
   * matches it as the write lands. The cache's summary is that query's truth
   * (every op and catch-up re-checks it per message), and it may be newer
   * than the listing: a Done all whose write landed while a slow, paced
   * re-list was still reading pages put 22 archived threads back into the
   * Inbox's members (main, 2026-12-02 20:15 UTC). They stayed drawn in their
   * open bundle with no Done to offer, because the provider's report of the
   * write had already been caught up.
   */
  /**
   * The provider definition of the account `accountId` (null: no such
   * account any more). Throws when its provider is not registered: the
   * cache cannot judge where that provider lists its mail.
   */
  async function definitionOf(
    accountId: string,
  ): Promise<MailProviderDefinition | null> {
    const [row] = await db
      .select({ providerId: _mailAccounts.providerId })
      .from(_mailAccounts)
      .where(eq(_mailAccounts.id, accountId));
    if (!row) return null;
    const found = deps.providers().all.find((p) => p.id === row.providerId);
    if (!found) {
      throw new Error(
        `mail cache: account ${accountId} is on provider "${row.providerId}", which is not registered`,
      );
    }
    return found;
  }

  /** The stored summaries of `ids` (an id with none stored is absent). */
  async function storedSummaries(
    accountId: string,
    ids: readonly string[],
  ): Promise<Map<string, ThreadSummary>> {
    const rows = await db
      .select({
        threadId: _mailThreads.threadId,
        summary: _mailThreads.summary,
      })
      .from(_mailThreads)
      .where(
        and(
          eq(_mailThreads.accountId, accountId),
          inArray(_mailThreads.threadId, [...ids]),
        ),
      );
    return new Map(rows.map((r) => [r.threadId, loadSummary(r.summary)]));
  }

  async function stillMatching(
    q: QueryRow,
    accountId: string,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (!q.locallyMaintained || ids.length === 0) return new Set(ids);
    const filter =
      q.filter === null
        ? undefined
        : (decodeFilter(q.filter, MAIL_QUERY_COLUMNS) as Filter);
    const rows = await db
      .select({
        threadId: _mailThreads.threadId,
        summary: _mailThreads.summary,
      })
      .from(_mailThreads)
      .where(
        and(
          eq(_mailThreads.accountId, accountId),
          inArray(_mailThreads.threadId, [...ids]),
        ),
      );
    return new Set(
      rows
        .filter((r) => localMatchAt(loadSummary(r.summary), filter) !== null)
        .map((r) => r.threadId),
    );
  }

  /**
   * The predicate of a window's range `(after, until]` over members, above
   * coverage's floor — less every member an enrichment settled against the
   * filter (a "With attachments" view's thread found to have no file: the
   * provider's `has:attachment` matched an inline image). Only an
   * enrichment of the thread's current messages counts, so this never drops
   * on a guess; and `missing` counts through it, so a fill reads on past the
   * dropped members.
   */
  function rangeWhere(qr: QueryRow, w: MailWindowQuery) {
    const m = _mailQueryMembers;
    const parts = [eq(m.queryId, qr.queryId)];
    const required = requiredOf(qr);
    for (const [column, value] of Object.entries(required)) {
      const e = _mailThreadEnrichments;
      const t = _mailThreads;
      parts.push(
        notExists(
          db
            .select({ one: sql`1` })
            .from(e)
            .innerJoin(
              t,
              and(eq(t.accountId, e.accountId), eq(t.threadId, e.threadId)),
            )
            .where(
              and(
                eq(e.accountId, m.accountId),
                eq(e.threadId, m.threadId),
                sql`${e.settles}->>${column} = ${String(!value)}`,
                sql`${e.messageIds} = jsonb_path_query_array(${t.summary}, '$.messages[*].id')`,
              ),
            ),
        ),
      );
    }
    if (!qr.exhausted) {
      if (qr.floorAt === null) parts.push(sql`false`);
      else parts.push(gt(m.at, qr.floorAt));
    }
    if (w.after) {
      const c = cutOf(w.after);
      parts.push(
        or(
          lt(m.at, c.at),
          and(eq(m.at, c.at), sql`${collateC(m.threadId)} > ${c.id}`),
        )!,
      );
    }
    if (w.until) {
      const c = cutOf(w.until);
      parts.push(
        or(
          gt(m.at, c.at),
          and(eq(m.at, c.at), sql`${collateC(m.threadId)} <= ${c.id}`),
        )!,
      );
    }
    return and(...parts)!;
  }

  /**
   * How many rows the window still lacks above coverage's floor: 0 when
   * coverage answers it whole (`limit` rows above the floor — that pass the
   * residual, when there is one, and no deriver holds back — the range ends
   * above it, or the list is exhausted).
   */
  async function missing(
    qr: QueryRow,
    w: MailWindowQuery,
    residual: Filter | undefined,
  ): Promise<number> {
    if (qr.exhausted) return 0;
    if (qr.floorAt === null) return w.limit;
    if (w.until && cutOf(w.until).at.getTime() > qr.floorAt.getTime()) return 0;
    // A residual, or a deriver that may hold threads back: what counts is
    // the rows `pick` answers, not the members.
    if (residual !== undefined || derivers().length > 0) {
      const picked = await pick(qr.accountId, qr, w, residual);
      const short = Math.max(0, w.limit - picked.length);
      if (short === 0 || residual === undefined) return short;
      // One fold's members (`fold = X`, an open bundle): exactly what its
      // head counts — the query's processed members — so never a fill.
      // Processing more of the query is the folded window's (the Inbox
      // list's) to do, as its reader scrolls.
      if (namesColumn(residual, "fold") && !namesColumn(residual, "foldHead"))
        return 0;
      // Short of rows passing the residual: reading on down the provider
      // only helps while a thread that can pass it may still be below.
      return (await candidateBelowFloor(qr, residual)) ? short : 0;
    }
    const [r] = await db.select({ n: sql`count(*)::int`.mapWith(Number) }).from(
      db
        .select({ one: sql`1` })
        .from(_mailQueryMembers)
        .where(rangeWhere(qr, w))
        .limit(w.limit)
        .as("w"),
    );
    return Math.max(0, w.limit - r!.n);
  }

  /**
   * Whether a thread that can pass `residual` may still be missing from
   * `qr`'s coverage. The derivers that can say name every thread their
   * columns pass it for (`MailRowDeriver.candidates`; several: a thread
   * must be in each); none can say → true (read on as for any window). A
   * candidate missing from coverage is one not a member of the query whose
   * summary holds a message at or below the floor (coverage is complete for
   * every thread whose latest matching message is above it — a candidate
   * with every message above the floor that is no member does not match).
   * For a locally maintained query (the Inbox) that message must also match
   * the query's own filter: a candidate that has left the query (archived
   * by a Done all, read from the Done view) can never come back by reading
   * further down, so it must not send the fill paging the whole mailbox.
   * Only CACHED candidates count: derived columns are read from cached
   * summaries, so a thread evicted from the cache is in no window until a
   * listing brings it back (no backfill). With none below, the window is
   * answered short — whole: nothing the provider lists further down can pass.
   */
  async function candidateBelowFloor(
    qr: QueryRow,
    residual: Filter,
  ): Promise<boolean> {
    if (qr.floorAt === null) return true;
    const ids = await candidateIds(qr.accountId, residual);
    if (ids === null) return true;
    if (ids.size === 0) return false;
    const t = _mailThreads;
    const m = _mailQueryMembers;
    // The floor, widened: a message dated a little above it (the provider's
    // list clock is not the message's date) still counts as below.
    const below = new Date(qr.floorAt.getTime() + CANDIDATE_FLOOR_MARGIN_MS);
    // One array parameter, however many candidates (no bind-parameter cap).
    const where = and(
      eq(t.accountId, qr.accountId),
      sql`${t.threadId} = any(${sql.param([...ids])}::text[])`,
      sql`not exists (select 1 from ${m} where ${m.queryId} = ${qr.queryId} and ${m.threadId} = ${t.threadId})`,
      sql`exists (select 1 from jsonb_array_elements(${t.summary}->'messages') msg where (msg->>'date')::timestamptz <= ${below.toISOString()}::timestamptz)`,
    );
    if (!qr.locallyMaintained) {
      const [hit] = await db
        .select({ one: sql`1` })
        .from(t)
        .where(where)
        .limit(1);
      return hit !== undefined;
    }
    const filter =
      qr.filter === null
        ? undefined
        : (decodeFilter(qr.filter, MAIL_QUERY_COLUMNS) as Filter);
    let after: string | null = null;
    for (;;) {
      const rows = await db
        .select({ threadId: t.threadId, summary: t.summary })
        .from(t)
        .where(
          after === null
            ? where
            : and(where, sql`${collateC(t.threadId)} > ${after}`),
        )
        .orderBy(collateC(t.threadId))
        .limit(CANDIDATE_SCAN_PAGE);
      for (const r of rows) {
        const at = localMatchAt(loadSummary(r.summary), filter);
        if (at !== null && at.getTime() <= below.getTime()) return true;
      }
      if (rows.length < CANDIDATE_SCAN_PAGE) return false;
      after = rows.at(-1)!.threadId;
    }
  }

  /**
   * Every thread that can pass `residual`, as the derivers that can say name
   * them (`MailRowDeriver.candidates`; several: a thread must be in each), or
   * null when none can say (any thread may).
   */
  async function candidateIds(
    accountId: string,
    residual: Filter,
  ): Promise<Set<string> | null> {
    let ids: Set<string> | null = null;
    for (const d of derivers()) {
      if (d.candidates === undefined) continue;
      const named = await d.candidates(accountId, residual);
      if (named === null) continue;
      ids =
        ids === null
          ? new Set(named)
          : new Set(named.filter((id) => ids!.has(id)));
    }
    return ids;
  }

  /**
   * The rows of a filter the cache answers from its residual's CANDIDATES —
   * every thread a deriver names as able to pass the residual
   * (`MailRowDeriver.candidates`: Pending's threads still sorting or failed,
   * a bundle's sorted threads), cached, each summary checked against the
   * provider part per message (`localMatchAt`, the test a locally
   * maintained query is re-checked with), its derived columns against the
   * residual, a thread a deriver holds back left out; newest first by the
   * latest message matching the provider part, ties by id. The answer of
   * both `count` and such a window (`window`), so the sidebar's count and
   * the list it opens can never disagree. Null when the filter has no such
   * answer: no residual, a provider part over a provider-evaluated column
   * (only a locally maintained one is decided from summaries), or a residual
   * no deriver names the candidates of. No provider call: a candidate is a
   * thread the cache already holds (one evicted is in no such view until a
   * listing brings it back), so paging the provider can add none — Pending
   * outside the Inbox would otherwise page the whole mailbox back to its
   * oldest unsorted thread. Before, a residual window read its provider
   * part's members and the count read the candidates' own labels: 5 Inbox-
   * labelled threads no member of the Inbox query made Pending say 5 over an
   * empty list (main, 2026-12-03).
   */
  async function candidateRows(
    accountId: string,
    split: { provider: Filter | undefined; residual: Filter | undefined },
  ): Promise<{ member: Member; derived: MailDerivedRow }[] | null> {
    const { provider, residual } = split;
    if (!candidateAnswerable(split)) return null;
    const ids = await candidateIds(accountId, residual!);
    if (ids === null) return null;
    const t = _mailThreads;
    const all = [...ids];
    const out: { member: Member; derived: MailDerivedRow }[] = [];
    for (let i = 0; i < all.length; i += CANDIDATE_SCAN_PAGE) {
      const rows = await db
        .select({
          threadId: t.threadId,
          summary: t.summary,
          lastUsedAt: t.lastUsedAt,
        })
        .from(t)
        .where(
          and(
            eq(t.accountId, accountId),
            // One array parameter, however many candidates.
            sql`${t.threadId} = any(${sql.param(all.slice(i, i + CANDIDATE_SCAN_PAGE))}::text[])`,
          ),
        );
      const matching: Member[] = [];
      for (const r of rows) {
        const summary = loadSummary(r.summary);
        const at = localMatchAt(summary, provider);
        if (at === null) continue;
        matching.push({
          at,
          threadId: r.threadId,
          lastUsedAt: r.lastUsedAt,
          summary,
        });
      }
      const derived = await derivedOf(
        accountId,
        matching.map((m) => m.summary),
      );
      for (const member of matching) {
        const d = derived.get(member.threadId) ?? NOT_DERIVED;
        if (d.held) continue;
        if (!matchesFilter(d as never, residual as never, MAIL_DERIVED_COLUMNS))
          continue;
        out.push({ member, derived: d });
      }
    }
    // The members' order (`membersOf`): date descending, then id in C order.
    out.sort(
      (x, y) =>
        y.member.at.getTime() - x.member.at.getTime() ||
        (x.member.threadId < y.member.threadId
          ? -1
          : x.member.threadId > y.member.threadId
            ? 1
            : 0),
    );
    return out;
  }

  /**
   * How many threads of the account the cache holds pass `where`, exactly:
   * the length of its candidate answer (`candidateRows`) — what its window
   * lists. `none`: the cache holds no account. A filter with no candidate
   * answer throws — No flaw: a provider-evaluated query has only the
   * provider's estimates, and a residual with no candidates would read every
   * cached thread.
   */
  async function count(
    where: LiveWhereOf<typeof mailThreads>,
  ): Promise<MailThreadsCount> {
    const split = splitWindowWhere({ limit: 0, where: where as Filter });
    if (split.kind === "mixed") {
      throw new Error(
        `mail cache: count of a filter mixing provider and derived columns under one "or" (${split.columns.join(", ")})`,
      );
    }
    if (split.residual === undefined) {
      throw new Error(
        "mail cache: count needs a rule on a derived column (bundle, needs you, sorting): the provider's own counts are estimates",
      );
    }
    if (!candidateAnswerable(split)) {
      throw new Error(
        `mail cache: count over provider-evaluated columns (${providerOnlyColumns(split.provider).join(", ")}): only a locally maintained query has an exact local count`,
      );
    }
    const held = await heldAccountRow(eligibleProviders());
    if (held === null) return { kind: "none" };
    const rows = await candidateRows(held.row.id, split);
    if (rows === null) {
      throw new Error(
        "mail cache: count of a residual no deriver names the candidates of (it would read every cached thread)",
      );
    }
    return { kind: "count", n: rows.length };
  }

  /**
   * The people the held account's cached mail names, matching a typed
   * prefix (`mail.correspondents`). Postgres alone, no connection check:
   * `none` while the cache holds no account.
   */
  async function correspondents(prefix: string): Promise<MailCorrespondents> {
    const held = await heldAccountRow(eligibleProviders());
    if (held === null) return { kind: "none" };
    return {
      kind: "people",
      people: await readCorrespondents(
        db,
        held.row.id,
        held.row.address,
        prefix,
      ),
    };
  }

  /** The window's slice of a candidate answer: after its `after` cut, up to its `until`, at most `limit`. */
  function candidateWindow(
    all: readonly { member: Member; derived: MailDerivedRow }[],
    w: MailWindowQuery,
  ): { member: Member; derived: MailDerivedRow }[] {
    const after = w.after ? cutOf(w.after) : null;
    const until = w.until ? cutOf(w.until) : null;
    const key = (p: { member: Member }) => ({
      at: p.member.at,
      id: p.member.threadId,
    });
    return all
      .filter(
        (p) =>
          (after === null || precedes(after, key(p))) &&
          (until === null || !precedes(until, key(p))),
      )
      .slice(0, w.limit);
  }

  /** One member of a window, its summary loaded. */
  type Member = {
    at: Date;
    threadId: string;
    lastUsedAt: Date;
    summary: ThreadSummary;
  };

  /** Up to `limit` members of `w`'s range, newest first. */
  async function membersOf(
    qr: QueryRow,
    w: MailWindowQuery,
    limit: number,
  ): Promise<Member[]> {
    const m = _mailQueryMembers;
    const t = _mailThreads;
    const rows = await db
      .select({
        at: m.at,
        summary: t.summary,
        lastUsedAt: t.lastUsedAt,
        threadId: t.threadId,
      })
      .from(m)
      .innerJoin(
        t,
        and(eq(t.accountId, m.accountId), eq(t.threadId, m.threadId)),
      )
      .where(rangeWhere(qr, w))
      .orderBy(desc(m.at), collateC(m.threadId))
      .limit(limit);
    return rows.map((r) => ({ ...r, summary: loadSummary(r.summary) }));
  }

  /**
   * The window's members from coverage, at most `w.limit`, with their
   * derived columns: every member of the range when there is no residual,
   * else the members whose derived columns pass it — read down the range in
   * chunks until `limit` pass or the covered range ends (Mail v2 design §3:
   * a residual query's coverage is its provider part's).
   */
  async function pick(
    accountId: string,
    qr: QueryRow,
    w: MailWindowQuery,
    residual: Filter | undefined,
  ): Promise<{ member: Member; derived: MailDerivedRow }[]> {
    const out: { member: Member; derived: MailDerivedRow }[] = [];
    // A folded window (its residual names `foldHead`): each member's place
    // in its fold, from the query's fold table.
    const folds = namesColumn(residual, "foldHead")
      ? await foldsOf(accountId, qr)
      : null;
    const chunk =
      residual === undefined
        ? w.limit
        : Math.max(w.limit * RESIDUAL_CHUNK_FACTOR, RESIDUAL_CHUNK_MIN);
    let range = w;
    for (;;) {
      const members = await membersOf(qr, range, chunk);
      const derived = await derivedOf(
        accountId,
        members.map((x) => x.summary),
      );
      for (const member of members) {
        const plain = derived.get(member.threadId) ?? NOT_DERIVED;
        const d =
          folds === null ? plain : withFold(plain, member.threadId, folds);
        // Held back by its deriver (new mail being sorted): not a row yet.
        if (d.held) continue;
        if (
          residual !== undefined &&
          !matchesFilter(d as never, residual as never, MAIL_DERIVED_COLUMNS)
        )
          continue;
        out.push({ member, derived: d });
        if (out.length === w.limit) return out;
      }
      const last = members[members.length - 1];
      // A full chunk that left the window short (a residual, or a held
      // thread skipped) reads on down the covered range.
      if (members.length < chunk || !last) return out;
      range = {
        ...w,
        after: [last.at.toISOString(), last.threadId] as LiveCutKey,
      };
    }
  }

  /**
   * The window's rows from coverage. `touch` stamps the threads' use for
   * retention — a read the user made; a boot preload is not one (it writes
   * nothing).
   */
  async function answer(
    a: Pick<Account, "id">,
    qr: QueryRow,
    w: MailWindowQuery,
    residual: Filter | undefined,
    touch = true,
  ): Promise<MailThreadRow[]> {
    const picked = await pick(a.id, qr, w, residual);
    return rowsOfPicked(a, picked, requiredOf(qr), touch);
  }

  /**
   * Picked threads as rows: their use stamped for retention when `touch`
   * (a read the user made), enrichments laid over, the ones an enricher
   * still wants noted.
   */
  async function rowsOfPicked(
    a: Pick<Account, "id">,
    picked: readonly { member: Member; derived: MailDerivedRow }[],
    required: MailSettles,
    touch: boolean,
  ): Promise<MailThreadRow[]> {
    const t = _mailThreads;
    const now = wallNow("retention");
    const used = touch
      ? picked
          .filter((p) => now - p.member.lastUsedAt.getTime() > USED_TOUCH_MS)
          .map((p) => p.member.threadId)
      : [];
    if (used.length > 0) {
      await db
        .update(t)
        .set({ lastUsedAt: new Date(now) })
        .where(and(eq(t.accountId, a.id), inArray(t.threadId, used)));
    }
    const summaries = picked.map((p) => p.member.summary);
    const enr = await enrichmentsOf(
      a.id,
      summaries,
      required,
      new Map(picked.map((p) => [p.member.threadId, p.derived])),
    );
    if (touch) wantEnriched(a.id, summaries, enr, required);
    return picked.map((p) =>
      rowOf(
        p.member.summary,
        p.member.at,
        enr.get(p.member.threadId),
        p.derived,
      ),
    );
  }

  // ── row derivers (derivers.ts) ─────────────────────────────────────────

  const derivers = () => deps.derivers?.() ?? [];

  /** Each summary's derived columns, from every registered deriver; two answering one column of a thread throws. */
  async function derivedOf(
    accountId: string,
    summaries: readonly ThreadSummary[],
  ): Promise<Map<string, MailDerivedRow>> {
    const out = new Map<string, MailDerivedRow>();
    const all = derivers();
    if (all.length === 0 || summaries.length === 0) return out;
    const answered = new Map<string, Map<string, string>>();
    for (const d of all) {
      for (const [id, cols] of await d.rows(accountId, summaries)) {
        const seen = answered.get(id) ?? new Map<string, string>();
        answered.set(id, seen);
        for (const k of Object.keys(cols)) {
          if (CACHE_DERIVED.has(k)) {
            throw new Error(
              `mail cache: row deriver "${d.id}" answers "${k}", which the cache composes itself (the fold rule, a folded window)`,
            );
          }
          const other = seen.get(k);
          if (other !== undefined) {
            throw new Error(
              `mail cache: row derivers "${other}" and "${d.id}" both answer "${k}" for thread ${id}`,
            );
          }
          seen.set(k, d.id);
        }
        out.set(id, { ...(out.get(id) ?? NOT_DERIVED), ...cols });
      }
    }
    // The fold, from every deriver's columns at once (pins' lock and pin,
    // sorting's bundle): one rule, after all of them.
    const rule = deps.foldRule?.() ?? null;
    if (rule !== null) {
      for (const [id, d] of out) out.set(id, { ...d, fold: rule.foldOf(d) });
    }
    return out;
  }

  // ── folds (a folded window: one head row per value) ────────────────────

  /**
   * What a query's processed members fold into: per `fold` value, its head
   * (the newest member) and every member (id, date — newest first), how many
   * are unread and who wrote them; `more` while the query's coverage does
   * not reach the provider's end. Over the query's MEMBERS (its coverage),
   * held threads left out — exactly the rows its windows can answer, so a
   * head's count and the members its fold opens onto agree. Read once per
   * change: memoized per query by the change generation (`foldGeneration`,
   * bumped by every thread notify) and the coverage it read (a fill moves
   * the floor without a notify).
   */
  async function foldsOf(accountId: string, qr: QueryRow): Promise<QueryFolds> {
    const key = `${foldGeneration}|${qr.floorAt?.getTime() ?? "none"}|${qr.exhausted}`;
    const memo = foldMemo.get(qr.queryId);
    if (memo !== undefined && memo.key === key) return memo.value;
    const value = scanFolds(accountId, qr);
    foldMemo.set(qr.queryId, { key, value });
    // A failed scan is not kept: the next read scans again (and fails loudly).
    value.catch(() => {
      if (foldMemo.get(qr.queryId)?.value === value) {
        foldMemo.delete(qr.queryId);
      }
    });
    return value;
  }

  async function scanFolds(
    accountId: string,
    qr: QueryRow,
  ): Promise<QueryFolds> {
    const byValue = new Map<string, FoldEntry>();
    let range: MailWindowQuery = { limit: FOLD_SCAN_CHUNK, where: undefined };
    for (;;) {
      const members = await membersOf(qr, range, FOLD_SCAN_CHUNK);
      const derived = await derivedOf(
        accountId,
        members.map((x) => x.summary),
      );
      for (const m of members) {
        const d = derived.get(m.threadId) ?? NOT_DERIVED;
        if (d.held || d.fold === null) continue;
        let e = byValue.get(d.fold);
        if (e === undefined) {
          e = { members: [], unread: 0, senders: [] };
          byValue.set(d.fold, e);
        }
        e.members.push({ id: m.threadId, at: m.at });
        if (m.summary.unread) e.unread += 1;
        const first = m.summary.participants[0];
        if (
          first !== undefined &&
          e.senders.length < 4 &&
          !e.senders.some((p) => p.address === first.address)
        ) {
          e.senders.push(first);
        }
      }
      const last = members[members.length - 1];
      if (members.length < FOLD_SCAN_CHUNK || !last) break;
      range = {
        ...range,
        after: [last.at.toISOString(), last.threadId] as LiveCutKey,
      };
    }
    return { byValue, more: !qr.exhausted };
  }

  /** `d` as a folded window answers it: whether it is its fold's head, and the head's summary. */
  function withFold(
    d: MailDerivedRow,
    threadId: string,
    folds: QueryFolds,
  ): MailDerivedRow {
    if (d.fold === null) return d;
    const e = folds.byValue.get(d.fold);
    const head = e !== undefined && e.members[0]?.id === threadId;
    return {
      ...d,
      foldHead: head,
      foldSummary: head
        ? {
            count: e.members.length,
            unread: e.unread,
            more: folds.more,
            senders: e.senders,
          }
        : null,
    };
  }

  // ── thread enrichment (enrichment.ts) ──────────────────────────────────

  /** The settled columns a query's filter requires of every thread it holds. */
  function requiredOf(qr: QueryRow): MailSettles {
    return requiredSettles(
      qr.filter === null
        ? undefined
        : (decodeFilter(qr.filter, MAIL_QUERY_COLUMNS) as Filter),
    );
  }

  const enrichers = () => deps.enrichers?.() ?? [];

  /**
   * Each summary's enrichments as its row shows them: only results derived
   * from its current messages, `enriched` once every enricher that wants it
   * (shown in a view requiring `required`, with its `derived` columns — read
   * here when the caller has none) has one.
   */
  async function enrichmentsOf(
    accountId: string,
    summaries: readonly ThreadSummary[],
    required: MailSettles = {},
    derivedIn?: ReadonlyMap<string, MailDerivedRow>,
  ): Promise<Map<string, RowEnrichment>> {
    const out = new Map<string, RowEnrichment>();
    const all = enrichers();
    if (all.length === 0 || summaries.length === 0) return out;
    const derived = derivedIn ?? (await derivedOf(accountId, summaries));
    const stored = await db
      .select({
        threadId: _mailThreadEnrichments.threadId,
        enricher: _mailThreadEnrichments.enricher,
        messageIds: _mailThreadEnrichments.messageIds,
        data: _mailThreadEnrichments.data,
        settles: _mailThreadEnrichments.settles,
      })
      .from(_mailThreadEnrichments)
      .where(
        and(
          eq(_mailThreadEnrichments.accountId, accountId),
          inArray(
            _mailThreadEnrichments.threadId,
            summaries.map((s) => s.id as string),
          ),
        ),
      );
    const byThread = new Map<string, typeof stored>();
    for (const r of stored) {
      const list = byThread.get(r.threadId) ?? [];
      list.push(r);
      byThread.set(r.threadId, list);
    }
    for (const s of summaries) {
      const ids = messageIdsOf(s);
      const current = (byThread.get(s.id) ?? []).filter((r) =>
        sameIds(r.messageIds, ids),
      );
      const has = new Set(current.map((r) => r.enricher));
      const settles: MailSettles = {};
      for (const r of current) Object.assign(settles, r.settles);
      const columns: Partial<MailThreadRow> = {};
      for (const e of all) {
        if (!e.row) continue;
        const r = current.find((x) => x.enricher === e.id);
        const cols = e.row(r === undefined ? null : e.schema.parse(r.data));
        for (const k of Object.keys(cols)) {
          if (k in columns) {
            throw new Error(
              `mail cache: two enrichers answer the row column "${k}" (the second is "${e.id}")`,
            );
          }
        }
        Object.assign(columns, cols);
      }
      out.set(s.id, {
        enriched: all.every(
          (e) =>
            !enricherWants(e, s, derived.get(s.id) ?? NOT_DERIVED, required) ||
            has.has(e.id),
        ),
        settles,
        columns,
      });
    }
    return out;
  }

  /**
   * Per account: the shown threads still to enrich, most recently shown
   * first, each with what the view it was shown in requires.
   */
  const enrichWanted = new Map<
    string,
    { id: string; required: MailSettles }[]
  >();

  /**
   * Thread id → how many readers have it on screen now (`shown`: the per-row
   * `mail.thread-enrichment` value's subscriptions, which a DataView holds
   * for exactly the rows on screen). What a run picks first.
   */
  const onScreen = new Map<string, number>();
  /** Per account: the thread a run is reading in full now (waiting on the provider's idle quota included). */
  const enrichReading = new Map<string, string>();

  /**
   * A reader has `id` on screen until the returned stop: the enrichment run
   * reads the threads on screen before the rest (the order it re-picks in
   * before every read). Refcounted (two tabs, two views of one thread).
   */
  function shown(id: string): () => void {
    onScreen.set(id, (onScreen.get(id) ?? 0) + 1);
    // A thread still to enrich: the run (running, or started now) picks it next.
    for (const [accountId, wanted] of enrichWanted) {
      if (wanted.some((w) => w.id === id)) enrichments.trigger(accountId);
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      const n = (onScreen.get(id) ?? 0) - 1;
      if (n > 0) onScreen.set(id, n);
      else onScreen.delete(id);
      releaseScreenWaiters();
    };
  }

  /**
   * Whether a thread on screen is still to enrich on `accountId`: queued, or
   * being read now. The read counts: it waits on the same idle quota as a
   * prefetch, first come first served, so a prefetch read released at the
   * pick (when only the queue counted) went ahead of the very row it was to
   * wait for — and made enrichment.test.ts's "body prefetch waits" fail on
   * main (report-1796171001-alfjwi).
   */
  function screenPending(accountId: string): boolean {
    const reading = enrichReading.get(accountId);
    if (reading !== undefined && onScreen.has(reading)) return true;
    return (enrichWanted.get(accountId) ?? []).some((w) => onScreen.has(w.id));
  }

  /** The profiler layer a `screenFirst` waiter is held under. */
  const SCREEN_FIRST_WAIT = "mail-screen-first";
  /** Per account: what waits for the rows on screen to be read first (`screenFirst`). */
  const screenWaiters = new Map<string, (() => void)[]>();

  /**
   * Resolves once no thread on screen is queued for enrichment or being read
   * for it: the other
   * speculative reads (body prefetch) wait on it, so the rows a person looks
   * at take the idle budget first. Both share the provider's speculative
   * queue, first come first served — on the real account (2026-11-30) a cold
   * Inbox's 25-body prefetch took ~3 of every 5 idle reads for 8 minutes
   * while "With attachments" showed rows waiting on their file names.
   *
   * Metered as the `mail-screen-first` queue wait: the waiter is held by the
   * enrichment run, itself mostly waiting on the account's quota. Unmetered,
   * a prefetch held here 183 s read as `mail-cache:prefetch took 183,700 ms
   * of its own` (report-1796089614-txchw7, 2026-12-01) with no work done.
   */
  async function screenFirst(accountId: string): Promise<void> {
    if (!screenPending(accountId)) return;
    const end = beginWait(SCREEN_FIRST_WAIT, "queue");
    try {
      await new Promise<void>((resolve) => {
        const list = screenWaiters.get(accountId) ?? [];
        list.push(resolve);
        screenWaiters.set(accountId, list);
      });
    } finally {
      end();
    }
  }

  /** Re-checks every waiter of `screenFirst` (a pick, a run's end, a row leaving the screen). */
  function releaseScreenWaiters() {
    for (const [accountId, list] of screenWaiters) {
      if (screenPending(accountId)) continue;
      screenWaiters.delete(accountId);
      for (const resolve of list) resolve();
    }
  }

  /**
   * Where `id` stands in its enrichment: `reading` (its full read runs now,
   * waiting on the provider's idle quota included), `queued` (waiting its
   * turn), or `none` (nothing to do: enriched, never wanted, or given up on
   * this version). Memory only.
   */
  function enrichmentState(id: string): MailThreadEnrichmentState {
    for (const reading of enrichReading.values()) {
      if (reading === id) return "reading";
    }
    for (const wanted of enrichWanted.values()) {
      if (wanted.some((w) => w.id === id)) return "queued";
    }
    return "none";
  }

  /**
   * The next thread a run reads: the first wanted one on screen, else the
   * head (the most recently shown). Picked afresh before every read, so a
   * scroll or another view re-prioritises from the next read on.
   */
  function pickWanted(
    wanted: readonly { id: string; required: MailSettles }[],
  ): number {
    const i = wanted.findIndex((w) => onScreen.has(w.id));
    return i === -1 ? 0 : i;
  }

  /**
   * `account\0thread` → the summary version a run read in full and still
   * could not enrich (its content never held the summary's messages, a
   * derive that threw): not wanted again until the thread moves, so a
   * thread that never agrees is not fetched over and over (each write
   * re-reads the windows, which would want it again). Bounded, oldest out.
   */
  const enrichTried = new Map<string, string>();
  const triedKey = (accountId: string, id: string) => `${accountId}\0${id}`;

  /** Notes the shown threads not yet enriched, and starts a run for them. */
  function wantEnriched(
    accountId: string,
    summaries: readonly ThreadSummary[],
    enr: ReadonlyMap<string, RowEnrichment>,
    required: MailSettles,
  ) {
    const pending = summaries
      .filter(
        (s) =>
          enr.get(s.id)?.enriched === false &&
          enrichTried.get(triedKey(accountId, s.id)) !== s.version,
      )
      .map((s) => ({ id: s.id as string, required }));
    if (pending.length === 0) return;
    const fresh = new Set(pending.map((p) => p.id));
    const before = enrichWanted.get(accountId) ?? [];
    const next = [...pending, ...before.filter((p) => !fresh.has(p.id))].slice(
      0,
      ENRICH_WANTED_MAX,
    );
    enrichWanted.set(accountId, next);
    // Where each stands moved: newly queued, or cut from the queue.
    const kept = new Set(next.map((p) => p.id));
    const was = new Set(before.map((p) => p.id));
    const moved = [
      ...next.filter((p) => !was.has(p.id)).map((p) => p.id),
      ...before.filter((p) => !kept.has(p.id)).map((p) => p.id),
    ];
    if (moved.length > 0) deps.notifyEnrichment?.(moved);
    enrichments.trigger(accountId);
  }

  /**
   * Runs every enricher that wants the thread and has no result for its
   * current messages over `content` (the thread's full content, holding
   * exactly the summary's messages), and stores the results. Notifies the
   * thread when one was written: its row gains its files, or loses its
   * paperclip and its place in a view that required one.
   */
  async function enrich(
    accountId: string,
    summary: ThreadSummary,
    content: ThreadContent,
    required: MailSettles = {},
  ): Promise<void> {
    const candidates = enrichers();
    if (candidates.length === 0) return;
    const derived =
      (await derivedOf(accountId, [summary])).get(summary.id) ?? NOT_DERIVED;
    // With the content in hand, whether the thread has files is known, not
    // guessed: the summary's hint (Gmail: `multipart/mixed`) misses a file
    // outside `mixed` — a calendar invite sent as `multipart/alternative`
    // (thread 1a25a97b8d28d47b, 2026-12-09: its invite.ics never read, no
    // paperclip). A hint with no file still asks, so its row is corrected.
    const known: ThreadSummary = summary.hasAttachments
      ? summary
      : { ...summary, hasAttachments: hasFiles(content) };
    const all = candidates.filter((e) =>
      enricherWants(e, known, derived, required),
    );
    if (all.length === 0) return;
    const ids = messageIdsOf(summary);
    if (
      !sameIds(
        content.messages.map((m) => m.id as string),
        ids,
      )
    )
      return;
    const done = await db
      .select({
        enricher: _mailThreadEnrichments.enricher,
        messageIds: _mailThreadEnrichments.messageIds,
      })
      .from(_mailThreadEnrichments)
      .where(
        and(
          eq(_mailThreadEnrichments.accountId, accountId),
          eq(_mailThreadEnrichments.threadId, summary.id),
        ),
      );
    const current = new Set(
      done.filter((r) => sameIds(r.messageIds, ids)).map((r) => r.enricher),
    );
    const todo = all.filter((e) => !current.has(e.id));
    if (todo.length === 0) return;
    const now = new Date();
    const values = [];
    for (const e of todo) {
      // Its own entry, never the caller's: an open awaits this from inside
      // `mail.thread`'s loader, and only a loader entry's queries count as
      // its reads — an enricher's own (Mail sorting's invites checking
      // mail_invites) counted there were a route drift for a table the
      // reader never reads (report-1796411329-w7w2hd). What an enricher
      // derives reaches the row through the result stored below, which the
      // cache announces itself. Nested, so its lane stays the caller's (an
      // open's interactive, the run's background) and its time is named.
      const r = await runTracked(
        "mail-cache:enricher",
        () => e.derive(content, { accountId, summary }),
        { variant: e.id },
      );
      values.push({
        accountId,
        threadId: summary.id as string,
        enricher: e.id,
        messageIds: ids,
        data: e.schema.parse(r.data),
        settles: r.settles ?? {},
        enrichedAt: now,
      });
    }
    try {
      await db
        .insert(_mailThreadEnrichments)
        .values(values)
        .onConflictDoUpdate({
          target: [
            _mailThreadEnrichments.accountId,
            _mailThreadEnrichments.threadId,
            _mailThreadEnrichments.enricher,
          ],
          set: {
            messageIds: sql`excluded.message_ids`,
            data: sql`excluded.data`,
            settles: sql`excluded.settles`,
            enrichedAt: now,
          },
          // A result already current (a later enrichment of the thread's
          // present messages landed first) is never replaced by an older one.
          setWhere: sql`${_mailThreadEnrichments.messageIds} is distinct from (
            select jsonb_path_query_array(t.summary, '$.messages[*].id')
            from ${_mailThreads} t
            where t.account_id = ${_mailThreadEnrichments.accountId}
              and t.thread_id = ${_mailThreadEnrichments.threadId})`,
        });
    } catch (err) {
      // Its thread was deleted meanwhile: nothing to enrich.
      if (isForeignKeyViolation(err)) return;
      throw err;
    }
    notifyThreads([summary.id]);
  }

  /**
   * One enrichment run: the shown threads still pending, each picked afresh
   * before its read — the first on screen, else the most recently shown
   * (`pickWanted`). A thread whose stored body holds its current
   * messages is enriched from it (no provider call); else its body is
   * fetched at speculative priority — into the reader's body store, so
   * opening it after is instant and it is never fetched twice — and
   * enriched from that (`fetchBody` enriches every body it stores).
   */
  async function enrichRun(accountId: string) {
    try {
      await enrichRunInner(accountId);
    } finally {
      // Ended — drained, the account moved, or a read failed (reported; the
      // next window read queues its rows again): nothing waits on its queue.
      const dropped = (enrichWanted.get(accountId) ?? []).map((w) => w.id);
      enrichWanted.delete(accountId);
      if (dropped.length > 0) deps.notifyEnrichment?.(dropped);
      releaseScreenWaiters();
    }
  }

  async function enrichRunInner(accountId: string) {
    if (enrichers().length === 0) return;
    const a = await account();
    if (a.id !== accountId) return;
    for (;;) {
      const wanted = enrichWanted.get(accountId) ?? [];
      if (wanted.length === 0) return;
      const at = pickWanted(wanted);
      const { id: next, required } = wanted[at]!;
      enrichWanted.set(accountId, [
        ...wanted.slice(0, at),
        ...wanted.slice(at + 1),
      ]);
      enrichReading.set(accountId, next);
      // After the read is marked: the picked row is still pending (being
      // read), so a waiter for it is not woken just to wait again.
      releaseScreenWaiters();
      deps.notifyEnrichment?.([next]);
      try {
        await enrichOne(a, next, required);
      } finally {
        enrichReading.delete(accountId);
        deps.notifyEnrichment?.([next]);
        // The read was what a `screenFirst` waiter may be waiting on.
        releaseScreenWaiters();
      }
    }
  }

  /** Reads `next` in full for the enrichers that want it (in a view requiring `required`). */
  async function enrichOne(a: Account, next: string, required: MailSettles) {
    await holding(a.id, async (hold) => {
      await hold.add([next]);
      const [r] = await db
        .select({
          summary: _mailThreads.summary,
          stale: _mailThreads.stale,
          messageIds: _mailThreadBodies.messageIds,
          content: _mailThreadBodies.content,
        })
        .from(_mailThreads)
        .leftJoin(
          _mailThreadBodies,
          and(
            eq(_mailThreadBodies.accountId, _mailThreads.accountId),
            eq(_mailThreadBodies.threadId, _mailThreads.threadId),
          ),
        )
        .where(
          and(
            eq(_mailThreads.accountId, a.id),
            eq(_mailThreads.threadId, next),
          ),
        );
      // Gone: nothing to enrich.
      if (!r) return;
      let summary = loadSummary(r.summary);
      // Stale (not known current: a reset, a catch-up past its bound, a
      // given-up op), or stored by an older schema (it lacks what the
      // derivers read: Mail sorting's stage 1 needs each message's sender
      // and list headers). Waiting for its next listing would never end
      // for a row no listing reaches — an Inbox kept locally is never
      // re-listed, and Pending is answered from cached candidates with no
      // listing at all (main, 2026-12-03: an archived Nov 2 newsletter read
      // "sorting…" in Pending for good). So it is re-read here, at the
      // run's own priority — one metadata read, after which the deriver may
      // already have settled what this run was about to read in full for.
      if (isStale(r)) {
        const fresh = await fetchSummaries(
          a,
          [threadIdKind.key(next)],
          speculative,
          hold,
        );
        const s = fresh.get(next);
        if (s === undefined) return;
        summary = s;
        notifyThreads([next]);
      }
      const e = (await enrichmentsOf(a.id, [summary], required)).get(
        summary.id,
      );
      if (e?.enriched !== false) return;
      if (
        r.messageIds !== null &&
        r.content !== null &&
        bodyAnswers(r.messageIds, summary)
      ) {
        await enrich(a.id, summary, loadContent(r.content), required);
        return;
      }
    });
    // Outside the hold: `fetchBody` holds the thread itself, and enriches
    // what it stores for the view's requirement too.
    if (await stillUnenriched(a, next, required)) {
      const read = await fetchBody(a, next, speculative, required);
      // It may have joined another flight of the same thread (a prefetch),
      // which enriched for no view: enrich for this one (a no-op when done).
      if (read !== null) {
        await enrich(a.id, read.summary, read.content, required);
      }
      if (read !== null && !(await enrichedNow(a, next, required))) {
        const key = triedKey(a.id, next);
        enrichTried.delete(key);
        enrichTried.set(key, read.summary.version);
        if (enrichTried.size > ENRICH_TRIED_MAX) {
          enrichTried.delete(enrichTried.keys().next().value!);
        }
      }
    }
  }

  /** Whether every enricher `id` is wanted by (in a view requiring `required`) has a current result. */
  async function enrichedNow(
    a: Account,
    id: string,
    required: MailSettles,
  ): Promise<boolean> {
    const [r] = await db
      .select({ summary: _mailThreads.summary })
      .from(_mailThreads)
      .where(
        and(eq(_mailThreads.accountId, a.id), eq(_mailThreads.threadId, id)),
      );
    // Gone: nothing left to enrich.
    if (!r) return true;
    const summary = loadSummary(r.summary);
    const e = (await enrichmentsOf(a.id, [summary], required)).get(summary.id);
    return e?.enriched !== false;
  }

  /** Whether `id` is current, not stale, without a stored body and still wanted by an enricher. */
  async function stillUnenriched(
    a: Account,
    id: string,
    required: MailSettles,
  ): Promise<boolean> {
    const [r] = await db
      .select({
        summary: _mailThreads.summary,
        stale: _mailThreads.stale,
        messageIds: _mailThreadBodies.messageIds,
      })
      .from(_mailThreads)
      .leftJoin(
        _mailThreadBodies,
        and(
          eq(_mailThreadBodies.accountId, _mailThreads.accountId),
          eq(_mailThreadBodies.threadId, _mailThreads.threadId),
        ),
      )
      .where(
        and(eq(_mailThreads.accountId, a.id), eq(_mailThreads.threadId, id)),
      );
    if (!r || r.stale) return false;
    const summary = loadSummary(r.summary);
    if (r.messageIds !== null && bodyAnswers(r.messageIds, summary)) {
      return false;
    }
    const e = (await enrichmentsOf(a.id, [summary], required)).get(summary.id);
    return e?.enriched === false;
  }

  const enrichments = createKeyedCoalescer<string>({
    name: "mail-cache-enrich",
    rootEntry: "mail-cache:enrich",
    run: (accountId) => background("enrich", () => enrichRun(accountId))(),
  });

  // ── summaries ───────────────────────────────────────────────────────────

  async function upsertSummaries(
    accountId: string,
    found: ThreadSummary[],
    learned: MailLearnedBy,
  ) {
    if (found.length === 0) return;
    // What the change sync sees for the first time: each message no stored
    // summary of its thread held (a new thread's every message). A message
    // the cache already showed is never "arrived", whatever moved it.
    const arrived = new Set<string>();
    if (learned === "sync") {
      const before = await db
        .select({
          threadId: _mailThreads.threadId,
          summary: _mailThreads.summary,
        })
        .from(_mailThreads)
        .where(
          and(
            eq(_mailThreads.accountId, accountId),
            inArray(
              _mailThreads.threadId,
              found.map((s) => s.id as string),
            ),
          ),
        );
      const known = new Set(
        before.flatMap((r) => messageIdsOf(loadSummary(r.summary))),
      );
      for (const s of found)
        for (const id of messageIdsOf(s)) if (!known.has(id)) arrived.add(id);
    }
    const now = new Date();
    await db
      .insert(_mailThreads)
      .values(
        // By id: rows are locked in insert order, and every writer of several
        // threads locks them in that one order (`landPage`, `relabelCached`).
        [...found]
          .sort((x, y) => (x.id < y.id ? -1 : 1))
          .map((s) => ({
            accountId,
            threadId: s.id,
            version: s.version,
            summary: storeSummary(s),
            lastMessageAt: s.lastMessageAt,
            stale: false,
            fetchedAt: now,
            lastUsedAt: now,
          })),
      )
      .onConflictDoUpdate({
        target: [_mailThreads.accountId, _mailThreads.threadId],
        set: {
          version: sql`excluded.version`,
          summary: sql`excluded.summary`,
          lastMessageAt: sql`excluded.last_message_at`,
          stale: false,
          fetchedAt: now,
        },
      });
    await summarized(accountId, found, arrived);
    summaryEvictions.trigger(accountId);
  }

  /**
   * Every deriver hears the summaries just written, in the same step: where
   * new message ids first appear (`arrived`: Mail v2 sorting's stage 1),
   * before the caller answers or notifies.
   */
  async function summarized(
    accountId: string,
    found: ThreadSummary[],
    arrived: ReadonlySet<string>,
  ) {
    let othersMoved = false;
    for (const d of derivers()) {
      const effect = await d.summarized?.(accountId, found, { arrived });
      if (effect?.othersMoved === true) othersMoved = true;
    }
    // A deriver whose columns of OTHER threads moved with these summaries
    // (unsubscribe's per-sender counts): any open window may show one.
    if (othersMoved) notifyThreads();
  }

  async function deleteThreads(accountId: string, ids: readonly string[]) {
    if (ids.length === 0) return;
    await db
      .delete(_mailThreads)
      .where(
        and(
          eq(_mailThreads.accountId, accountId),
          inArray(_mailThreads.threadId, [...ids]),
        ),
      );
  }

  // ── summaries in use (what the cap never deletes) ──────────────────────

  /**
   * The summaries an operation of this process has read or is about to read
   * and will write rows referencing (a membership, a body, a triage op), by
   * account — what the cap's sweep never deletes. `add` registers ids BEFORE
   * the caller reads them, through the same gate the sweep deletes in: a
   * delete already running finishes first (the read then finds the thread
   * gone and re-reads it from the provider), and a delete that comes later
   * skips them. Released when the operation ends, whatever happens.
   */
  type SummaryHold = { add: (ids: readonly string[]) => Promise<void> };
  const inUse = new Map<string, number>();
  const summaryGate = createKeyedMutex("mail-cache-summary-gate");
  const inUseKey = (accountId: string, id: string) => `${accountId}\0${id}`;

  async function holding<T>(
    accountId: string,
    run: (hold: SummaryHold) => Promise<T>,
  ): Promise<T> {
    const mine = new Set<string>();
    const hold: SummaryHold = {
      add: (ids) =>
        summaryGate.run(accountId, async () => {
          for (const id of ids) {
            const k = inUseKey(accountId, id);
            if (mine.has(k)) continue;
            mine.add(k);
            inUse.set(k, (inUse.get(k) ?? 0) + 1);
          }
        }),
    };
    try {
      return await run(hold);
    } finally {
      for (const k of mine) {
        const n = inUse.get(k)! - 1;
        if (n === 0) inUse.delete(k);
        else inUse.set(k, n);
      }
    }
  }

  // ── the summary cap (design §3: LRU, ~50k) ─────────────────────────────

  const summaryCap = deps.summaryCap ?? (() => MAIL_SUMMARY_CAP);

  /** `(id, id, …)`, one param each (never empty). */
  const idList = (ids: readonly string[]) =>
    sql`(${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})`;

  /**
   * Holds the cached summaries under the cap, least recently used first
   * (`last_used_at`): threads no query holds go first; only past them are
   * threads a covered query holds evicted, each such query's coverage cut
   * back above the evicted threads (its floor raised just past their latest `at`,
   * its members at or below the floor dropped, no longer exhausted) — a
   * covered range never misses a member, a window reaching below the new
   * floor fills from the provider again. Never a thread fetched or used in
   * the last {@link SUMMARY_EVICT_GRACE_MS}, nor one with a triage op not yet
   * at the provider. Open windows are not notified: what they show is still
   * true, their next read answers from what is left.
   */
  async function evictSummaries(accountId: string) {
    const cap = summaryCap();
    const [c] = await executeRows(db, {
      row: z.object({ n: z.coerce.number() }),
      query: sql`select count(*) as n from ${_mailThreads} where account_id = ${accountId}`,
    });
    let excess = c!.n - cap;
    if (excess <= 0) return;
    const graceFloor = new Date(wallNow("retention") - SUMMARY_EVICT_GRACE_MS);
    const evictable = sql`
      t.account_id = ${accountId}
      and t.last_used_at < ${graceFloor} and t.fetched_at < ${graceFloor}`;
    const held = sql`exists (
      select 1 from ${_mailQueryMembers} m
      where m.account_id = t.account_id and m.thread_id = t.thread_id)`;
    /** The ids this process keeps now: in use, or with a triage op pending. */
    const kept = () => [
      ...new Set([
        ...[...inUse.keys()]
          .filter((k) => k.startsWith(`${accountId}\0`))
          .map((k) => k.slice(accountId.length + 1)),
        ...pendingOps.keys(),
      ]),
    ];
    /** The least recently used evictable threads a query holds (or none holds). */
    const pick = async (byHeld: boolean) => {
      const keep = kept();
      return (
        await executeRows(db, {
          row: z.object({ thread_id: z.string() }),
          query: sql`
            select t.thread_id from ${_mailThreads} t
            where ${evictable} and ${byHeld ? held : sql`not ${held}`}
              ${keep.length === 0 ? sql`` : sql`and t.thread_id not in ${idList(keep)}`}
            order by t.last_used_at, t.thread_id collate "C"
            limit ${Math.min(excess, SUMMARY_EVICT_BATCH)}`,
        })
      ).map((r) => r.thread_id);
    };
    /**
     * Deletes those of `ids` no query holds now: one placed meanwhile (a
     * fill of another query) stays, its membership whole. Answers how many went.
     */
    const deleteUnheld = (ids: string[]) =>
      summaryGate.run(accountId, async () => {
        // In use now (an operation registered it since the pick), or with
        // a triage op on its way to the provider: kept.
        const free = ids.filter(
          (id) => !inUse.has(inUseKey(accountId, id)) && !pendingOps.has(id),
        );
        if (free.length === 0) return 0;
        const gone = await db
          .delete(_mailThreads)
          .where(
            and(
              eq(_mailThreads.accountId, accountId),
              inArray(_mailThreads.threadId, free),
              lt(_mailThreads.lastUsedAt, graceFloor),
              lt(_mailThreads.fetchedAt, graceFloor),
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(_mailQueryMembers)
                  .where(
                    and(
                      eq(_mailQueryMembers.accountId, _mailThreads.accountId),
                      eq(_mailQueryMembers.threadId, _mailThreads.threadId),
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: _mailThreads.threadId });
        return gone.length;
      });
    // Threads no query holds: deleted outright.
    while (excess > 0) {
      const ids = await pick(false);
      if (ids.length === 0) break;
      const n = await deleteUnheld(ids);
      excess -= n;
      if (n === 0) break;
    }
    // Threads a query holds: its coverage cut back first, under its lock (a
    // fill, re-list or catch-up of it may be moving its floor).
    while (excess > 0) {
      const victims = await pick(true);
      if (victims.length === 0) return;
      const queries = await db
        .selectDistinct({ queryId: _mailQueryMembers.queryId })
        .from(_mailQueryMembers)
        .where(
          and(
            eq(_mailQueryMembers.accountId, accountId),
            inArray(_mailQueryMembers.threadId, victims),
          ),
        );
      for (const { queryId } of queries) {
        await queryMutex.run(String(queryId), async () => {
          // Read again under the lock (it may have waited on a fill): only
          // victims still evictable — not used, fetched or taken in use
          // meanwhile — at their places now.
          const keep = new Set(kept());
          const still = victims.filter((id) => !keep.has(id));
          if (still.length === 0) return;
          const evictable = await db
            .select({
              threadId: _mailQueryMembers.threadId,
              at: _mailQueryMembers.at,
              messages: messageStamps(_mailThreads.summary),
            })
            .from(_mailQueryMembers)
            .innerJoin(
              _mailThreads,
              and(
                eq(_mailThreads.accountId, _mailQueryMembers.accountId),
                eq(_mailThreads.threadId, _mailQueryMembers.threadId),
              ),
            )
            .where(
              and(
                eq(_mailQueryMembers.queryId, queryId),
                inArray(_mailQueryMembers.threadId, still),
                lt(_mailThreads.lastUsedAt, graceFloor),
                lt(_mailThreads.fetchedAt, graceFloor),
              ),
            );
          if (evictable.length === 0) return;
          const [q] = await db
            .select({ floorAt: _mailQueries.floorAt })
            .from(_mailQueries)
            .where(eq(_mailQueries.queryId, queryId));
          if (!q) return;
          const definition = await definitionOf(accountId);
          if (definition === null) return;
          // Just above the furthest-reaching victim (`memberPosition`: its
          // date, or where its message is listed when that is later): a
          // member AT the floor is not claimed, and a fill lists from `floor`
          // down (exclusive), so the floor must sit above the victim for the
          // next fill to place it.
          const cut =
            Math.max(
              ...evictable.map((r) =>
                memberPosition(definition, r.messages, r.at),
              ),
            ) + 1;
          const floor =
            q.floorAt !== null && q.floorAt.getTime() > cut
              ? q.floorAt
              : new Date(cut);
          // Dropped: every member the new floor no longer reaches. One
          // listed above it (delivered late, dated below it) stays: no fill
          // lists it again.
          const below = await db
            .select({
              threadId: _mailQueryMembers.threadId,
              at: _mailQueryMembers.at,
              stored: _mailThreads.threadId,
              messages: messageStamps(_mailThreads.summary),
            })
            .from(_mailQueryMembers)
            .leftJoin(
              _mailThreads,
              and(
                eq(_mailThreads.accountId, _mailQueryMembers.accountId),
                eq(_mailThreads.threadId, _mailQueryMembers.threadId),
              ),
            )
            .where(
              and(
                eq(_mailQueryMembers.queryId, queryId),
                lte(_mailQueryMembers.at, floor),
              ),
            );
          const drop = below
            .filter(
              (r) =>
                r.stored === null ||
                !covers(
                  definition,
                  { exhausted: false, floorAt: floor },
                  r.messages,
                  r.at,
                ),
            )
            .map((r) => r.threadId);
          await writeAtomically(db, [
            db
              .update(_mailQueries)
              .set({ floorAt: floor, exhausted: false })
              .where(eq(_mailQueries.queryId, queryId)),
            drop.length === 0
              ? null
              : db
                  .delete(_mailQueryMembers)
                  .where(
                    and(
                      eq(_mailQueryMembers.queryId, queryId),
                      inArray(_mailQueryMembers.threadId, drop),
                    ),
                  ),
          ]);
        });
      }
      const n = await deleteUnheld(victims);
      excess -= n;
      if (n === 0) return;
    }
  }

  const summaryEvictions = createKeyedCoalescer<string>({
    name: "mail-cache-summary-cap",
    rootEntry: "mail-cache:summary-cap",
    run: (accountId) =>
      background("summary cap", () => evictSummaries(accountId))(),
  });

  /**
   * Re-reads `ids` from the provider: found upserted, gone deleted; a
   * per-thread failure thrown. `hold`: the caller's operation, which keeps
   * them from the summary cap until it ends.
   */
  async function fetchSummaries(
    a: Account,
    ids: readonly ThreadId[],
    o: MailCallOptions,
    hold: SummaryHold,
    learned: MailLearnedBy = "read",
  ): Promise<Map<string, ThreadSummary>> {
    const out = new Map<string, ThreadSummary>();
    if (ids.length === 0) return out;
    await hold.add(ids);
    const results = await a.provider.getThreads(ids, o);
    const gone: string[] = [];
    for (const r of results) {
      // An op still pending on the thread is laid over what the provider
      // said (its write has not landed): what is stored and what the
      // caller re-checks membership on.
      if (r.kind === "found") out.set(r.id, withPending(r.summary));
      else if (r.kind === "gone") gone.push(r.id);
      else throw r.error;
    }
    await upsertSummaries(a.id, [...out.values()], learned);
    await deleteThreads(a.id, gone);
    return out;
  }

  /**
   * The summaries of `threads`, current enough to place `messages` (each
   * hit's message): cached and not stale and holding the message, else
   * re-read. A thread gone at the provider is absent from the answer.
   */
  async function summariesFor(
    a: Account,
    hits: readonly { thread: ThreadId; message: string }[],
    o: MailCallOptions,
    hold: SummaryHold,
  ): Promise<Map<string, ThreadSummary>> {
    const ids = [...new Set(hits.map((h) => h.thread))];
    // Held before it is read: the summary cap never deletes one between this
    // read and the membership the caller writes for it.
    await hold.add(ids);
    const cached = new Map<string, ThreadSummary>();
    const rows = await db
      .select({
        threadId: _mailThreads.threadId,
        summary: _mailThreads.summary,
        stale: _mailThreads.stale,
      })
      .from(_mailThreads)
      .where(
        and(
          eq(_mailThreads.accountId, a.id),
          inArray(_mailThreads.threadId, ids),
        ),
      );
    for (const r of rows)
      if (!isStale(r)) cached.set(r.threadId, loadSummary(r.summary));
    const need = new Set<ThreadId>();
    for (const h of hits) {
      const s = cached.get(h.thread);
      if (!s || !s.messages.some((m) => m.id === h.message)) need.add(h.thread);
    }
    const fetched = await fetchSummaries(a, [...need], o, hold);
    for (const id of need) {
      const s = fetched.get(id);
      if (s) cached.set(id, s);
      else cached.delete(id);
    }
    return cached;
  }

  // ── fill ────────────────────────────────────────────────────────────────

  /**
   * Extends a query's coverage down the provider's message list until the
   * window `missing()` nothing or the list ends. Each processed hit is committed with
   * the floor it allows, so a fill cut short (offline mid-way) keeps what it
   * placed and a later one resumes at its cut.
   *
   * Runs under the query's FILL lock (the caller's), its provider calls
   * outside the coverage lock: each batch is committed under `queryMutex`,
   * and only if the coverage is still where the fill left it. The summary cap
   * may have cut it back meanwhile (a raised floor), a re-list or a
   * catch-up re-checked its members (a new verified cursor), or a re-list
   * marked it exhausted: the batch is dropped and the fill starts again from
   * the coverage as it stands, so its older listing never overwrites a newer
   * writer's.
   *
   * `quiet` (a growth read's: a window past rows its reader already has): a
   * step that placed no row the window shows makes the fill's next calls
   * `quiet`'s priority — growth that adds nothing visible is background work
   * (live's rule, `LiveSourceRead`) — and a step that did place one makes
   * them `o`'s again. Before, the Inbox folded into bundles listed page after
   * page in the foreground, each adding no row: on main 2026-12-02 16:29 UTC
   * 6 pages in 2.4 s spent Gmail's minute and the next waited 42 s, a
   * person's open behind it (report-1795741309-f9e293).
   */
  async function fill(
    a: Account,
    queryId: number,
    missingOf: (qr: QueryRow) => Promise<number>,
    o: MailCallOptions,
    quiet?: MailCallPriority,
  ): Promise<QueryRow> {
    return holding(a.id, (hold) =>
      fillHeld(a, queryId, missingOf, o, quiet, hold),
    );
  }

  async function fillHeld(
    a: Account,
    queryId: number,
    missingOf: (qr: QueryRow) => Promise<number>,
    loud: MailCallOptions,
    quiet: MailCallPriority | undefined,
    hold: SummaryHold,
  ): Promise<QueryRow> {
    let o = loud;
    /** What the window lacked before the last step committed: null while no step has. */
    let lackBeforeStep: number | null = null;
    const slack = a.definition.capabilities.listOrderSlackMs;
    let qr = await queryById(queryId);
    const pq = providerQuery(qr.providerQuery);
    let olderThan: Date | null = null;
    let cursor: Parameters<MailProvider["listMessages"]>[1]["cursor"] = null;
    let pending: { thread: ThreadId; message: string }[] = [];
    let listEnded = false;
    /** (Re)starts the listing at `qr`'s cut. */
    const startAt = (from: QueryRow) => {
      qr = from;
      olderThan =
        qr.floorAt === null ? null : new Date(qr.floorAt.getTime() + slack);
      cursor = null;
      pending = [];
      listEnded = false;
    };
    startAt(qr);
    /**
     * Runs `write` under the coverage lock if the coverage is still as this
     * fill last saw it, answering the query after; moved by someone else, the
     * listing restarts at its new cut and nothing is written.
     */
    const commit = (write: () => Promise<void>) =>
      queryMutex.run(String(queryId), async () => {
        const now = await queryById(queryId);
        // The verified cursor too: a catch-up's re-check or a re-list moves
        // members without moving the floor, and stamps the cursor it is
        // current at. A batch listed before it would undo it (re-add a
        // thread archived meanwhile) under a query that still looks verified.
        const same =
          now.exhausted === qr.exhausted &&
          now.verifiedCursor === qr.verifiedCursor &&
          (now.floorAt?.getTime() ?? null) === (qr.floorAt?.getTime() ?? null);
        if (!same) {
          startAt(now);
          return;
        }
        await write();
        qr = await queryById(queryId);
        // How far back the query is checked moved: a list's end says so.
        deps.notifyCoverage?.();
      });
    for (let lack = await missingOf(qr); lack > 0; lack = await missingOf(qr)) {
      if (lackBeforeStep !== null && quiet !== undefined) {
        o = lack < lackBeforeStep ? loud : { ...loud, priority: quiet };
        lackBeforeStep = null;
      }
      if (pending.length === 0) {
        if (listEnded) {
          let ended = false;
          await commit(async () => {
            await db
              .update(_mailQueries)
              .set({ exhausted: true })
              .where(eq(_mailQueries.queryId, queryId));
            ended = true;
          });
          if (ended) return qr;
          continue;
        }
        const page = await a.provider.listMessages(
          pq,
          { olderThan, limit: LIST_PAGE, cursor },
          o,
        );
        pending = page.hits;
        cursor = page.next;
        listEnded = page.next === null;
        continue;
      }
      // Resolve the next threads' summaries — as many as the window still
      // lacks, plus a few for the slack (the last placed row is claimed only
      // once a message past it is placed), so a fill fetches what it places.
      const batch: typeof pending = [];
      const threads = new Set<string>();
      const take = Math.min(SUMMARY_BATCH_MAX, lack + SLACK_EXTRA_THREADS);
      for (const h of pending) {
        if (!threads.has(h.thread) && threads.size >= take) break;
        threads.add(h.thread);
        batch.push(h);
      }
      pending = pending.slice(batch.length);
      const summaries = await summariesFor(a, batch, o, hold);
      let floor = qr.floorAt?.getTime() ?? Infinity;
      const placed = new Map<string, number>();
      for (const h of batch) {
        const s = summaries.get(h.thread);
        // Gone since it was listed, or the message left it (deleted): not a member.
        const m = s?.messages.find((x) => x.id === h.message);
        if (!m) continue;
        const at = m.date.getTime();
        placed.set(h.thread, Math.max(placed.get(h.thread) ?? -Infinity, at));
        // How far the list has been read, on the list's own clock: by `at`, a
        // message delivered hours after its date would move the floor below
        // the mail listed after it, and the next fill, listing from there,
        // would never list that mail (`memberPosition`).
        floor = Math.min(floor, a.definition.listedAt(m).getTime() + slack);
      }
      const lackAtStep = lack;
      await commit(async () => {
        lackBeforeStep = lackAtStep;
        // The floor still moves past every placed hit (the list was read
        // that far); only a thread matching the query now becomes a member.
        const keep = await stillMatching(qr, a.id, [...placed.keys()]);
        const members = [...placed].filter(([id]) => keep.has(id));
        await writeAtomically(db, [
          members.length === 0
            ? null
            : db
                .insert(_mailQueryMembers)
                .values(
                  members.map(([threadId, at]) => ({
                    queryId,
                    accountId: a.id,
                    threadId,
                    at: new Date(at),
                  })),
                )
                .onConflictDoUpdate({
                  target: [
                    _mailQueryMembers.queryId,
                    _mailQueryMembers.threadId,
                  ],
                  set: {
                    at: sql`greatest(${_mailQueryMembers.at}, excluded.at)`,
                  },
                }),
          floor === Infinity
            ? null
            : db
                .update(_mailQueries)
                .set({ floorAt: new Date(floor) })
                .where(eq(_mailQueries.queryId, queryId)),
        ]);
      });
    }
    return qr;
  }

  /**
   * Re-lists a query from the head down to its floor and replaces the members
   * above it with what the provider answers now (stale-while-revalidate for a
   * query a change may have moved). Notifies when anything moved.
   *
   * The provider is read OUTSIDE the query's lock, which is taken only to
   * write: a re-list runs at background priority, and its paced calls wait
   * for room behind every foreground call — under the lock, a person's read
   * of the same query (a fill, at foreground) waited on that background
   * work, pacer waits included (27 s on `mutex:mail-cache-query`,
   * report-1795721325-z5j6zz). Written only if the query is still as the
   * re-list found it (its coverage and its verified cursor): a fill, a read's
   * own listing or a catch-up that moved it meanwhile is newer than this
   * answer, and a query left unverified is re-listed by its next read. A
   * triage op's re-check moves members without touching those, so a thread
   * with an op still pending keeps its membership as it stands.
   */
  function relist(a: Account, queryId: number): Promise<void> {
    return holding(a.id, (hold) => relistHeld(a, queryId, hold));
  }

  async function relistHeld(a: Account, queryId: number, hold: SummaryHold) {
    const [before] = await db
      .select()
      .from(_mailQueries)
      .where(eq(_mailQueries.queryId, queryId));
    // Evicted, or its account's cache dropped, since the read that asked.
    if (!before || before.verifiedCursor === a.cursor) return;
    const slack = a.definition.capabilities.listOrderSlackMs;
    const pq = providerQuery(before.providerQuery);
    const oldFloor = before.exhausted
      ? -Infinity
      : (before.floorAt?.getTime() ?? Infinity);
    /** Each listed thread: its member `at` and how far down it reaches (`memberPosition`). */
    const found = new Map<string, { at: number; pos: number }>();
    let floor = Infinity;
    let cursor: Parameters<MailProvider["listMessages"]>[1]["cursor"] = null;
    let exhausted = false;
    while (floor > oldFloor) {
      const page = await a.provider.listMessages(
        pq,
        { olderThan: null, limit: LIST_PAGE, cursor },
        bg,
      );
      let i = 0;
      for (; i < page.hits.length && floor > oldFloor; i += 25) {
        const batch = page.hits.slice(i, i + 25);
        const summaries = await summariesFor(a, batch, bg, hold);
        for (const h of batch) {
          const m = summaries
            .get(h.thread)
            ?.messages.find((x) => x.id === h.message);
          if (!m) continue;
          const at = m.date.getTime();
          const listedAt = a.definition.listedAt(m).getTime();
          const was = found.get(h.thread);
          found.set(h.thread, {
            at: Math.max(was?.at ?? -Infinity, at),
            pos: Math.max(was?.pos ?? -Infinity, at, listedAt),
          });
          // On the list's own clock, as a fill's floor (`fillHeld`).
          floor = Math.min(floor, listedAt + slack);
        }
      }
      // The list ended AND every hit of its last page was placed: only then
      // is everything below known. Stopped early, the old floor stands.
      if (page.next === null) {
        exhausted = i >= page.hits.length;
        break;
      }
      cursor = page.next;
    }
    const keepFloor = exhausted ? null : Math.max(floor, oldFloor);
    await queryMutex.run(String(queryId), async () => {
      const [q] = await db
        .select()
        .from(_mailQueries)
        .where(eq(_mailQueries.queryId, queryId));
      if (
        !q ||
        q.verifiedCursor !== before.verifiedCursor ||
        q.exhausted !== before.exhausted ||
        (q.floorAt?.getTime() ?? null) !== (before.floorAt?.getTime() ?? null)
      )
        return;
      const current = await db
        .select({
          threadId: _mailQueryMembers.threadId,
          at: _mailQueryMembers.at,
        })
        .from(_mailQueryMembers)
        .where(eq(_mailQueryMembers.queryId, queryId));
      // Replaced: every member reaching above the floor it re-listed to —
      // by its date, or by where its message is listed (`memberPosition`: a
      // late-delivered one dated below it); the rest it never reached.
      const above = (pos: number) => keepFloor === null || pos > keepFloor;
      const low = current.filter((r) => !above(r.at.getTime()));
      const lowSummaries =
        low.length === 0
          ? new Map<string, ThreadSummary>()
          : await storedSummaries(
              a.id,
              low.map((r) => r.threadId),
            );
      const was = new Map(
        current
          .filter((r) => {
            if (above(r.at.getTime())) return true;
            const stored = lowSummaries.get(r.threadId);
            return (
              stored !== undefined &&
              above(memberPosition(a.definition, stored.messages, r.at))
            );
          })
          .map((r) => [r.threadId, r.at.getTime()]),
      );
      // A thread with a triage op not yet written to the provider keeps the
      // membership the op's re-check gave it: the provider's listing may
      // predate the write (an archived thread still listed in the Inbox).
      // A thread listed but no longer matching (an op that landed while
      // the listing was read) is no member: `stillMatching`.
      const listed = [...found]
        .filter(([id, f]) => above(f.pos) && !pendingOps.has(id))
        .map(([id, f]) => [id, f.at] as const);
      const keep = await stillMatching(
        q,
        a.id,
        listed.map(([id]) => id),
      );
      const now = new Map<string, number>(
        listed.filter(([id]) => keep.has(id)),
      );
      for (const [id, at] of was) if (pendingOps.has(id)) now.set(id, at);
      const moved =
        was.size !== now.size ||
        [...now].some(([id, at]) => was.get(id) !== at);
      const gone = [...was.keys()].filter((id) => !now.has(id));
      await writeAtomically(db, [
        gone.length === 0
          ? null
          : db
              .delete(_mailQueryMembers)
              .where(
                and(
                  eq(_mailQueryMembers.queryId, queryId),
                  inArray(_mailQueryMembers.threadId, gone),
                ),
              ),
        now.size === 0
          ? null
          : db
              .insert(_mailQueryMembers)
              .values(
                [...now].map(([threadId, at]) => ({
                  queryId,
                  accountId: a.id,
                  threadId,
                  at: new Date(at),
                })),
              )
              .onConflictDoUpdate({
                target: [_mailQueryMembers.queryId, _mailQueryMembers.threadId],
                set: { at: sql`excluded.at` },
              }),
        db
          .update(_mailQueries)
          .set({
            verifiedCursor: a.cursor,
            ...(exhausted ? { exhausted: true } : {}),
          })
          .where(eq(_mailQueries.queryId, queryId)),
      ]);
      if (moved) notifyThreads();
    });
  }

  // ── catch-up: the account's changes since its cursor ───────────────────

  /**
   * The account's changes since its cursor, applied. Answers whether it ran
   * for `accountId` (false: the connected account is another one now).
   * Each page's cursor is saved only once all its effects are written — the
   * mailbox relist included — so a step failing mid-way re-reads that page;
   * the threads already moved are notified whatever happens after.
   */
  function catchUp(accountId: string): Promise<boolean> {
    return holding(accountId, (hold) => catchUpHeld(accountId, hold));
  }

  async function catchUpHeld(
    accountId: string,
    hold: SummaryHold,
  ): Promise<boolean> {
    const a = await account();
    if (a.id !== accountId) return false;
    let cursor = a.cursor;
    const moved = new Set<string>();
    try {
      for (;;) {
        // Before the read: a summary stored after it may hold more than the
        // history does (relabelCached).
        const readAt = new Date();
        const changes = await a.provider.changesSince(cursor, bg);
        if (changes.kind === "reset") {
          const next = await a.provider.currentCursor(bg);
          await writeAtomically(db, [
            db
              .update(_mailThreads)
              .set({ stale: true })
              .where(eq(_mailThreads.accountId, a.id)),
            db
              .update(_mailQueries)
              .set({ verifiedCursor: null })
              .where(eq(_mailQueries.accountId, a.id)),
            db
              .update(_mailAccounts)
              .set({ cursor: next })
              .where(eq(_mailAccounts.id, a.id)),
          ]);
          moved.clear();
          notifyThreads();
          // Counts may have moved in the history lost: relisted now.
          await relistMailboxes(a, bg);
          return true;
        }
        const ids = [
          ...changes.threads,
          ...changes.relabeled.map((r) => r.thread),
        ];
        const lost = changes.deletions;
        // An answer with more to come is behind the mailbox by up to its page
        // budget: its labels may be older than a summary already stored (a
        // fill's, a landed triage op's), and a deriver acts on what it sees
        // (pins end on leaving the Inbox). Its relabels are re-read instead:
        // rare (Gmail: past 5,000 records).
        const relabeled = changes.more ? [] : changes.relabeled;
        let read: ThreadChangesRead | null = null;
        if (ids.length > 0 || lost.length > 0) {
          read = await readThreadChanges(
            { ...a, cursor: changes.next },
            changes.more ? ids : changes.threads,
            relabeled,
            lost,
            hold,
            readAt,
            (id) => moved.add(id),
          );
          for (const id of ids) moved.add(id);
          for (const d of lost) moved.add(d.thread);
        }
        // Counts move with mail on every provider, and only a relist reads
        // them (and, `mailboxDefinitions: "relist"`, the definitions) — per
        // page, before its cursor (a page is up to 5,000 records: rare).
        if (changes.mailboxes === "changed") await relistMailboxes(a, bg);
        // Every provider call of the page is behind: it lands whole or not
        // at all.
        await landPage(a, cursor, changes.next, read);
        cursor = changes.next;
        if (!changes.more) break;
      }
    } finally {
      if (moved.size > 0) {
        notifyThreads([...moved]);
        prefetches.trigger(a.id);
      }
    }
    return true;
  }

  /** What a page's changed threads read as: what `landPage` re-checks the queries on. */
  type ThreadChangesRead = {
    /** The threads read, their summaries stored: judged as stored when the page lands. */
    ids: readonly string[];
    /** Past the re-read bounds: some changed thread is not in `ids`. */
    partial: boolean;
  };

  /**
   * Reads a page's changed threads into the cache: a relabel laid over its
   * cached summary, every other one re-read, a new one read — whatever state
   * the queries are in, since this is the one place mail is learned as it
   * arrives. A thread that only lost messages is read only when a cached
   * summary holds some that are left (`dropDeleted`). (Until 2026-12-24 new mail was read only while some query was
   * verified: with none, each step dropped it and moved the cursor past it,
   * reporting success — report-1798071667-zyj9bo.)
   */
  async function readThreadChanges(
    a: Account,
    changed: readonly ThreadId[],
    relabeled: readonly MailThreadRelabel[],
    deletions: readonly MailThreadDeletion[],
    hold: SummaryHold,
    readAt: Date,
    dropped: (id: string) => void,
  ): Promise<ThreadChangesRead> {
    // A relabel costs no provider call: before, each was a full summary
    // re-read (Gmail: 40 units), paced at background's share (~940 units a
    // minute). On main (2026-12-02 22:36 UTC) a step re-read 135 threads the
    // user had archived or read in Mail — the echoes of its own writes, 1
    // with new mail — for ~6 min, starved prefetch, enrichment and the
    // sorting model's reads all that time, and started over on each of 6
    // restarts (a page's cursor is saved at its end).
    const relabelledNow = await relabelCached(a, relabeled, hold, readAt);
    const ids = [
      ...changed,
      ...relabeled.map((r) => r.thread).filter((id) => !relabelledNow.has(id)),
      ...(await dropDeleted(a, deletions, dropped)),
    ];
    const cachedRows = await db
      .select({ threadId: _mailThreads.threadId })
      .from(_mailThreads)
      .where(
        and(
          eq(_mailThreads.accountId, a.id),
          inArray(_mailThreads.threadId, [...ids]),
        ),
      );
    const cached = new Set(cachedRows.map((r) => r.threadId));
    const fresh = ids.filter((id) => !cached.has(id));
    let toRead: ThreadId[] = ids.filter((id) => cached.has(id));
    let partial = false;
    if (toRead.length > CATCH_UP_REFETCH_MAX) {
      // Too many to re-read now: re-read each when it is next listed.
      await db
        .update(_mailThreads)
        .set({ stale: true })
        .where(
          and(
            eq(_mailThreads.accountId, a.id),
            inArray(_mailThreads.threadId, toRead),
          ),
        );
      toRead = [];
      partial = true;
    }
    // Past the bound, the re-list of the queries left unverified reads those
    // a cached view holds; any other is read when a window first lists it.
    if (fresh.length > CATCH_UP_NEW_MAX) partial = true;
    else toRead = [...toRead, ...fresh];
    // A thread gone at the provider is deleted here, its memberships with it.
    // The one place mail is learned as it ARRIVES (the change sync): a
    // deriver may treat it as new (Mail sorting holds it while it sorts).
    const summaries = await fetchSummaries(a, toRead, bg, hold, "sync");
    for (const [id, s] of relabelledNow) summaries.set(id, s);
    return { ids: [...summaries.keys()], partial };
  }

  /**
   * Threads that only lost messages for good, with no provider call for the
   * two common cases: one not cached holds nothing to correct (it can be no
   * query's member, and nothing arrived on it), and one whose current summary
   * holds only deleted messages is dropped as `gone`. Answered, for the
   * caller to re-read: the cached ones with messages left (or a stale
   * summary), and any thread another operation holds (`inUse`) — its provider
   * read may predate the deletion and be stored after this. Asked before the
   * rows are read: one held only later reads the provider after the deletion.
   * (Its old answer still wins if stored after the re-read's: no summary
   * write compares versions.)
   *
   * `dropped` hears each thread dropped once that is committed, so it is
   * notified though a read after it fails. Only those: nothing else of the
   * page is known to have changed yet, and a replay drops nothing.
   */
  async function dropDeleted(
    a: Account,
    deletions: readonly MailThreadDeletion[],
    dropped: (id: string) => void,
  ): Promise<ThreadId[]> {
    if (deletions.length === 0) return [];
    const held = new Set(
      deletions
        .map((d) => d.thread)
        .filter((id) => inUse.has(inUseKey(a.id, id))),
    );
    const left: ThreadId[] = [...held];
    const gone: string[] = [];
    // Rows locked, in id order (as every locker of several): a summary
    // stored meanwhile is judged, never deleted unseen.
    await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          threadId: _mailThreads.threadId,
          summary: _mailThreads.summary,
          stale: _mailThreads.stale,
        })
        .from(_mailThreads)
        .where(
          and(
            eq(_mailThreads.accountId, a.id),
            inArray(
              _mailThreads.threadId,
              deletions.map((d) => d.thread),
            ),
          ),
        )
        .orderBy(asc(_mailThreads.threadId))
        .for("update");
      const cached = new Map(rows.map((r) => [r.threadId, r]));
      for (const d of deletions) {
        const row = cached.get(d.thread);
        if (row === undefined || held.has(d.thread)) continue;
        const deleted = new Set<string>(d.messages);
        if (
          !isStale(row) &&
          loadSummary(row.summary).messages.every((m) => deleted.has(m.id))
        )
          gone.push(d.thread);
        else left.push(d.thread);
      }
      if (gone.length === 0) return;
      await tx
        .delete(_mailThreads)
        .where(
          and(
            eq(_mailThreads.accountId, a.id),
            inArray(_mailThreads.threadId, gone),
          ),
        );
    });
    for (const id of gone) dropped(id);
    return left;
  }

  /**
   * Lands a page of changes: every locally maintained query re-checked on
   * the threads read, per message, and the queries' and the account's cursor
   * moved from `from` to `next` — in ONE transaction. A step cut off anywhere
   * before (offline, the machine asleep, a restart) so leaves both where they
   * were, and the next one applies the page again to queries still verified.
   * Saved apart, a step cut off in between left the queries ahead of the
   * account: the next took them all for behind and unverified them (main,
   * 2026-12-23 20:14 UTC, report-1798071667-zyj9bo).
   *
   * Under the coverage lock of every query it re-checks (a fill or re-list
   * may be moving a floor), each row read again inside. Only a query verified
   * exactly at `from` stays verified, at `next`: one that missed an earlier
   * step, or any past the re-read bounds, is unverified (`relistUnverified`).
   *
   * Judged on the summaries as stored NOW, their rows locked: the page's
   * provider calls (the mailbox relist, waiting on quota) sit between the
   * read and here, and a triage op may have moved a thread meanwhile.
   */
  async function landPage(
    a: Account,
    from: ChangeCursor,
    next: ChangeCursor,
    read: ThreadChangesRead | null,
  ): Promise<void> {
    if (read === null) {
      // Nothing moved: every query verified at the old cursor stays so.
      await writeAtomically(db, [
        db
          .update(_mailQueries)
          .set({ verifiedCursor: next })
          .where(
            and(
              eq(_mailQueries.accountId, a.id),
              eq(_mailQueries.verifiedCursor, from),
            ),
          ),
        db
          .update(_mailAccounts)
          .set({ cursor: next })
          .where(eq(_mailAccounts.id, a.id)),
      ]);
      return;
    }
    const local = await db
      .select({ queryId: _mailQueries.queryId })
      .from(_mailQueries)
      .where(
        and(
          eq(_mailQueries.accountId, a.id),
          eq(_mailQueries.locallyMaintained, true),
          isNotNull(_mailQueries.verifiedCursor),
        ),
      )
      .orderBy(asc(_mailQueries.queryId));
    const queryIds = local.map((q) => q.queryId);
    await underCoverageLocks(queryIds, () =>
      db.transaction(async (tx) => {
        const queries = await tx
          .select()
          .from(_mailQueries)
          .where(inArray(_mailQueries.queryId, queryIds))
          .orderBy(asc(_mailQueries.queryId))
          // Not `update`: that would also hold off a triage op's membership
          // insert (its foreign key check), which takes no coverage lock.
          .for("no key update");
        const stored = await tx
          .select({ summary: _mailThreads.summary })
          .from(_mailThreads)
          .where(
            and(
              eq(_mailThreads.accountId, a.id),
              inArray(_mailThreads.threadId, [...read.ids]),
            ),
          )
          .orderBy(asc(_mailThreads.threadId))
          .for("share");
        const summaries = stored.map((r) => loadSummary(r.summary));
        for (const q of queries) {
          const kept = !read.partial && q.verifiedCursor === from;
          await tx
            .update(_mailQueries)
            .set({ verifiedCursor: kept ? next : null })
            .where(eq(_mailQueries.queryId, q.queryId));
          if (!kept) continue;
          const filter =
            q.filter === null
              ? undefined
              : (decodeFilter(q.filter, MAIL_QUERY_COLUMNS) as Filter);
          const enter: { threadId: string; at: Date }[] = [];
          const leave: string[] = [];
          for (const s of summaries) {
            const at = localMatchAt(s, filter);
            if (at !== null && covers(a.definition, q, s.messages, at)) {
              enter.push({ threadId: s.id, at });
            } else leave.push(s.id);
          }
          if (enter.length > 0) {
            await tx
              .insert(_mailQueryMembers)
              .values(
                enter.map((e) => ({
                  queryId: q.queryId,
                  accountId: a.id,
                  ...e,
                })),
              )
              .onConflictDoUpdate({
                target: [_mailQueryMembers.queryId, _mailQueryMembers.threadId],
                set: { at: sql`excluded.at` },
              });
          }
          if (leave.length > 0) {
            await tx
              .delete(_mailQueryMembers)
              .where(
                and(
                  eq(_mailQueryMembers.queryId, q.queryId),
                  inArray(_mailQueryMembers.threadId, leave),
                ),
              );
          }
        }
        await tx
          .update(_mailAccounts)
          .set({ cursor: next })
          .where(eq(_mailAccounts.id, a.id));
      }),
    );
  }

  /**
   * `run` under the coverage lock of every query in `queryIds` (ascending).
   * The one place that holds more than one: every other holder takes a single
   * lock and does only database work under it, so none can wait on this one
   * while it waits on them.
   */
  function underCoverageLocks(
    queryIds: readonly number[],
    run: () => Promise<void>,
  ): Promise<void> {
    const [first, ...rest] = queryIds;
    if (first === undefined) return run();
    return queryMutex.run(String(first), () => underCoverageLocks(rest, run));
  }

  /**
   * Re-lists, in the background, every locally maintained view a step ended
   * without keeping (a history reset, a page past the re-read bounds, an op
   * given up on). Nobody may be reading: left to the next read, mail that
   * arrived meanwhile stayed unknown to everything but an open Mail app
   * (sorting, the site's mail checks). A provider-evaluated query is left to
   * its next read — every change unverifies it — and so is a search, or a
   * query never filled (it holds nothing to correct).
   */
  async function relistUnverified(accountId: string): Promise<void> {
    const behind = await db
      .select({ queryId: _mailQueries.queryId })
      .from(_mailQueries)
      .innerJoin(_mailAccounts, eq(_mailAccounts.id, _mailQueries.accountId))
      .where(
        and(
          eq(_mailQueries.accountId, accountId),
          eq(_mailQueries.locallyMaintained, true),
          eq(_mailQueries.isSearch, false),
          or(isNotNull(_mailQueries.floorAt), eq(_mailQueries.exhausted, true)),
          sql`${_mailQueries.verifiedCursor} is distinct from ${_mailAccounts.cursor}`,
        ),
      );
    for (const q of behind) relists.trigger(q.queryId);
  }

  /**
   * Lays each relabel over its cached summary, in one transaction with the
   * rows locked (a triage op's prediction, written the same way, waits or is
   * waited on — never overwritten by a summary read before it), the ops
   * still pending laid over after. Only a summary current, holding every
   * named message and stored before the history was read (`readAt`: one a
   * fill or open stored since may be newer than the history's labels) is
   * relabelled: any other is left to the caller to re-read (answered: the
   * ones relabelled). Rows are locked in id order, so two lockers of
   * overlapping sets never deadlock.
   */
  async function relabelCached(
    a: Account,
    relabeled: readonly MailThreadRelabel[],
    hold: SummaryHold,
    readAt: Date,
  ): Promise<Map<string, ThreadSummary>> {
    const out = new Map<string, ThreadSummary>();
    if (relabeled.length === 0) return out;
    const byThread = new Map(relabeled.map((r) => [r.thread as string, r]));
    await hold.add(relabeled.map((r) => r.thread));
    await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          threadId: _mailThreads.threadId,
          summary: _mailThreads.summary,
          stale: _mailThreads.stale,
          fetchedAt: _mailThreads.fetchedAt,
        })
        .from(_mailThreads)
        .where(
          and(
            eq(_mailThreads.accountId, a.id),
            inArray(_mailThreads.threadId, [...byThread.keys()]),
          ),
        )
        .orderBy(asc(_mailThreads.threadId))
        .for("update");
      const now = new Date();
      for (const row of rows) {
        if (isStale(row) || row.fetchedAt.getTime() > readAt.getTime())
          continue;
        const r = byThread.get(row.threadId)!;
        const s = loadSummary(row.summary);
        const held = new Set(s.messages.map((m) => m.id as string));
        if (!r.messages.every((m) => held.has(m.id))) continue;
        const next = withPending(relabelSummary(s, r));
        await tx
          .update(_mailThreads)
          .set({
            version: next.version,
            summary: storeSummary(next),
            fetchedAt: now,
          })
          .where(
            and(
              eq(_mailThreads.accountId, a.id),
              eq(_mailThreads.threadId, row.threadId),
            ),
          );
        out.set(row.threadId, next);
      }
    });
    // Nothing arrived: a relabel names only messages the summary held.
    if (out.size > 0) await summarized(a.id, [...out.values()], new Set());
    return out;
  }

  // ── background ──────────────────────────────────────────────────────────

  /**
   * Work no read waits on — a prefetch, a re-list, a sync step, a summary-cap
   * sweep — runs as its own ROOT `bg` entry (`mail-cache:<what>`, its
   * coalescer's `rootEntry`), never inside the read that asked for it. A
   * coalescer starts a run in its asker's context otherwise, so before this
   * every prefetch a window read or a thread open triggered ran as part of
   * that `loader`: on main (2026-11-27 01:01–01:11 UTC) prefetch pacing
   * itself into Gmail's background share — waits it is designed to make — was
   * filed 34 times as `wait gmail-quota` against `loader mail.threads` /
   * `mail.thread` (up to 101 s), whose own reads had answered from the cache,
   * and its database work ran in the interactive lane beside the reads a
   * person waits on. A `bg` op's queue wait is no reader's (slow-ops), and
   * its queries take the background lane. Every caller awaiting such a run
   * (the sync tick, a test's `catchUp`) waits on it as the coalescer's join.
   */
  function background(what: string, run: () => Promise<void>) {
    return async () => {
      try {
        await run();
      } catch (err) {
        // Offline or disconnected: the next read says so, typed. Anything
        // else is a failure to surface.
        if (
          err instanceof MailUnreachableError ||
          err instanceof MailNotConnectedError ||
          err instanceof ResourceRefusal
        )
          return;
        deps.onBackgroundError(what, err);
      }
    };
  }

  /**
   * One sync step of an account (design §5): its changes since the cursor
   * applied (`catchUp`), the outcome recorded on the account row — what
   * `mail.account-status` reads, so the status is as of the last step (a
   * read's, the tick's, the idle job's). Not connected and offline are
   * recorded, not reported; any other failure is recorded AND reported.
   */
  async function syncStep(accountId: string) {
    let failure: {
      kind: "offline" | "not-connected" | "fault";
      message: string;
      dial: UnreachableFailure | null;
    } | null = null;
    let recorded = true;
    try {
      recorded = await catchUp(accountId);
      if (recorded) await relistUnverified(accountId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (
        err instanceof MailNotConnectedError ||
        err instanceof ResourceRefusal
      ) {
        // `account()` refuses not-connected (and offline with nothing held,
        // which a held account with a cursor never is).
        failure = { kind: "not-connected", message, dial: null };
      } else if (err instanceof MailUnreachableError) {
        failure = { kind: "offline", message, dial: null };
      } else {
        // A fault some layer wrapped around a call that never reached its
        // host: kept classified, so the row folds it under an outage.
        failure = { kind: "fault", message, dial: unreachableFailureIn(err) };
        deps.onBackgroundError("sync", err);
      }
    }
    if (recorded) {
      const now = new Date();
      await db
        .update(_mailAccounts)
        .set(
          failure === null
            ? { syncedAt: now, syncFailure: null }
            : { syncFailure: { at: now.toISOString(), ...failure } },
        )
        .where(eq(_mailAccounts.id, accountId));
    }
    deps.notifyStatus();
  }

  // The account's sync step, serialised and coalesced per account: a read's
  // catch-up, the fallback tick and the idle job fold into one trailing run.
  const catchUps = createKeyedCoalescer<string>({
    name: "mail-cache-catch-up",
    rootEntry: "mail-cache:sync",
    run: (accountId) => syncStep(accountId),
  });
  const relists = createKeyedCoalescer<number>({
    name: "mail-cache-relist",
    rootEntry: "mail-cache:re-list",
    run: (queryId) =>
      background("re-list", async () => relist(await account(), queryId))(),
  });

  // ── thread content (the reader, design §3–4) ───────────────────────────

  const budget = deps.bodyBudgetBytes ?? (() => MAIL_BODY_BUDGET_BYTES);
  const contentFlights = createInflight("mail-thread-content");
  /** The thread each account last opened: whose neighbours are prefetched. */
  const lastOpened = new Map<string, string>();

  /** `id`'s summary, current: cached and not stale, else re-read (null: gone). */
  async function currentSummary(
    a: Account,
    id: string,
    o: MailCallOptions,
    hold: SummaryHold,
  ): Promise<ThreadSummary | null> {
    await hold.add([id]);
    const [r] = await db
      .select({ summary: _mailThreads.summary, stale: _mailThreads.stale })
      .from(_mailThreads)
      .where(
        and(eq(_mailThreads.accountId, a.id), eq(_mailThreads.threadId, id)),
      );
    if (r && !isStale(r)) return loadSummary(r.summary);
    try {
      const fetched = await fetchSummaries(a, [threadIdKind.key(id)], o, hold);
      return fetched.get(id) ?? null;
    } catch (err) {
      // Offline, a summary not known current still answers (a cached
      // answer stands while the provider cannot be reached; the next read
      // online re-reads it).
      if (err instanceof MailUnreachableError && r) {
        return loadSummary(r.summary);
      }
      throw err;
    }
  }

  /**
   * Fetches `id`'s content from the provider and stores it (one flight per
   * thread: an open joins the prefetch of the same thread), its summary read
   * again when the two disagree on the messages (the thread moved between
   * the reads), and the thread notified only if that re-read changed it: a
   * provider whose two answers keep disagreeing changes nothing, and the
   * open windows and reader a notify re-reads would fetch it again, without
   * end. Null: gone.
   */
  function fetchBody(
    a: Account,
    id: string,
    o: MailCallOptions,
    required: MailSettles = {},
  ): Promise<MailThreadRead | null> {
    // Keyed by priority too: an open never waits on a prefetch's
    // background-priority fetch of the same thread.
    return contentFlights.run(`${a.id}\0${id}\0${o.priority}`, () =>
      holding(a.id, (hold) => fetchBodyHeld(a, id, o, hold, required)),
    );
  }

  /**
   * The threads whose last fetched content listed other messages than their
   * summary: what the two listed (`seen`), and whether that was reported.
   * It decides what is announced, never what is fetched. In memory: a restart
   * re-reads every open reader, and the report is one per thread by its
   * subject.
   */
  const mismatches = new Map<string, { seen: string; reported: boolean }>();
  const mismatchKey = (accountId: string, id: string) => `${accountId}\0${id}`;

  /**
   * Notes that `id`'s content and its summary, read again, list different
   * messages. One of the provider's answers may only lag behind the other, so
   * it is reported once a second fetch finds the very same difference: once
   * per thread, as counts only.
   */
  function noteMismatch(
    accountId: string,
    id: string,
    content: readonly string[],
    listed: readonly string[],
  ) {
    const key = mismatchKey(accountId, id);
    const seen = JSON.stringify([content, listed]);
    const before = mismatches.get(key);
    const lasts = before?.seen === seen;
    const reported = before?.reported ?? false;
    mismatches.set(key, { seen, reported: reported || lasts });
    if (!lasts || reported) return;
    const missingFrom = (from: readonly string[], ids: readonly string[]) =>
      ids.filter((x) => !from.includes(x)).length;
    deps.onBackgroundError(
      "thread content check",
      new SubjectError(
        `the provider's content and summary of a thread list different messages, the same ones on two fetches: ${content.length} in the content, ${listed.length} in the summary, ${missingFrom(listed, content)} only in the content, ${missingFrom(content, listed)} only in the summary (0 and 0: another order)`,
        { subject: `thread ${id}` },
      ),
    );
  }

  async function fetchBodyHeld(
    a: Account,
    id: string,
    o: MailCallOptions,
    hold: SummaryHold,
    required: MailSettles,
  ): Promise<MailThreadRead | null> {
    {
      let summary = await currentSummary(a, id, o, hold);
      if (summary === null) return null;
      // A one-message thread is read as that message: half the cost on
      // Gmail (messages.get, 60 units, against threads.get, 120). A reply
      // landed since the summary is not in it; the summary's next change
      // makes the stored body stale (bodyAnswers), as for a reply landed
      // just after a whole-thread read.
      const only = summary.messages.length === 1 ? summary.messages[0]! : null;
      const r =
        only === null
          ? await a.provider.getThreadContent(threadIdKind.key(id), o)
          : await a.provider.getMessageContent(
              threadIdKind.key(id),
              only.id,
              o,
            );
      if (r.kind === "gone") {
        await deleteThreads(a.id, [id]);
        return null;
      }
      const ids = r.content.messages.map((m) => m.id as string);
      if (!bodyAnswers(ids, summary)) {
        const fetched = await fetchSummaries(
          a,
          [threadIdKind.key(id)],
          o,
          hold,
        );
        const fresh = fetched.get(id);
        if (fresh === undefined) return null;
        // The list showed the thread as it was: it re-reads it.
        if (!sameSummary(summary, fresh)) notifyThreads([id]);
        summary = fresh;
      }
      const agrees = bodyAnswers(ids, summary);
      if (!agrees) noteMismatch(a.id, id, ids, messageIdsOf(summary));
      const now = new Date();
      try {
        await db
          .insert(_mailThreadBodies)
          .values({
            accountId: a.id,
            threadId: id,
            version: r.content.version,
            messageIds: ids,
            content: storeContent(r.content),
            bytes: contentBytes(r.content),
            fetchedAt: now,
            openedAt: null,
          })
          .onConflictDoUpdate({
            target: [_mailThreadBodies.accountId, _mailThreadBodies.threadId],
            set: {
              version: sql`excluded.version`,
              messageIds: sql`excluded.message_ids`,
              content: sql`excluded.content`,
              bytes: sql`excluded.bytes`,
              fetchedAt: now,
            },
          });
      } catch (err) {
        // Its thread was deleted meanwhile (a sync step found it gone, the
        // retention sweep): gone, as the provider would say.
        if (isForeignKeyViolation(err)) return null;
        throw err;
      }
      // Shown until now with the content that disagreed: an open reader
      // re-reads it, from the body just stored (which answers, so this ends).
      if (agrees && mismatches.delete(mismatchKey(a.id, id)))
        notifyThreads([id]);
      await evictBodies(a.id, id);
      await enrich(a.id, summary, r.content, required);
      return { summary, content: r.content };
    }
  }

  /**
   * Holds the stored bodies under the byte budget: the least recently opened
   * (a prefetched one by when it was fetched) go first, never `keep` (the
   * body just stored). An evicted body is fetched again on its next open.
   */
  async function evictBodies(accountId: string, keep: string) {
    const over = await executeRows(db, {
      row: z.object({ thread_id: z.string() }),
      query: sql`
        select thread_id from (
          select thread_id, sum(bytes) over (
            order by coalesce(opened_at, fetched_at) desc, thread_id collate "C"
          ) as running
          from ${_mailThreadBodies} where account_id = ${accountId}
        ) r
        where r.running > ${budget()} and r.thread_id <> ${keep}`,
    });
    if (over.length === 0) return;
    await db.delete(_mailThreadBodies).where(
      and(
        eq(_mailThreadBodies.accountId, accountId),
        inArray(
          _mailThreadBodies.threadId,
          over.map((r) => r.thread_id),
        ),
      ),
    );
  }

  /** The provider's typed failures as the thread's reasons; anything else as is. */
  function unavailable(err: unknown): unknown {
    if (err instanceof MailThreadUnavailableError) return err;
    if (err instanceof MailNotConnectedError) {
      return new MailThreadUnavailableError("not-connected", err.message);
    }
    if (err instanceof MailUnreachableError) {
      return new MailThreadUnavailableError(
        "offline-not-cached",
        `Offline: this conversation is not cached (${err.message})`,
      );
    }
    // `account()` refuses as the threads window does (not connected, or
    // offline with nothing held).
    if (err instanceof ResourceRefusal) {
      return new MailThreadUnavailableError(
        err.code === "not-connected" || err.code === "provider-not-chosen"
          ? err.code
          : "offline-not-cached",
        err.message,
      );
    }
    return err;
  }

  /** `id` as the reader reads it, its body from the store when it still answers, else fetched. */
  async function readThread(
    id: string,
    open: boolean,
    o: MailCallOptions = fg,
  ): Promise<{ a: Account; read: MailThreadRead }> {
    try {
      const a = await account();
      return await holding(a.id, async (hold) => ({
        a,
        read: await readHeld(a, id, open, hold, o),
      }));
    } catch (err) {
      throw unavailable(err);
    }
  }

  async function readHeld(
    a: Account,
    id: string,
    open: boolean,
    hold: SummaryHold,
    o: MailCallOptions,
  ): Promise<MailThreadRead> {
    {
      const summary = await currentSummary(a, id, o, hold);
      if (summary === null) {
        throw new MailThreadUnavailableError(
          "gone",
          "This conversation is no longer in the mailbox.",
        );
      }
      const [b] = await db
        .select({
          messageIds: _mailThreadBodies.messageIds,
          content: _mailThreadBodies.content,
        })
        .from(_mailThreadBodies)
        .where(
          and(
            eq(_mailThreadBodies.accountId, a.id),
            eq(_mailThreadBodies.threadId, id),
          ),
        );
      const stored = b && bodyAnswers(b.messageIds, summary) ? b.content : null;
      let read: MailThreadRead | null =
        stored !== null && storedContentCurrent(stored)
          ? { summary, content: loadContent(stored) }
          : null;
      // A body stored before its thread was enriched (or by an enricher
      // registered since): derived now, no provider call.
      if (read !== null) await enrich(a.id, summary, read.content);
      if (read === null) {
        try {
          read = await fetchBody(a, id, o);
        } catch (err) {
          // A body stored by an older schema still reads offline, without
          // the fields added since: better than no body at all.
          if (stored === null || !(err instanceof MailUnreachableError)) {
            throw err;
          }
          read = { summary, content: loadContent(stored) };
        }
      }
      if (read === null) {
        throw new MailThreadUnavailableError(
          "gone",
          "This conversation is no longer in the mailbox.",
        );
      }
      if (open) {
        const now = new Date();
        await writeAtomically(db, [
          db
            .update(_mailThreadBodies)
            .set({ openedAt: now })
            .where(
              and(
                eq(_mailThreadBodies.accountId, a.id),
                eq(_mailThreadBodies.threadId, id),
              ),
            ),
          db
            .update(_mailThreads)
            .set({ lastUsedAt: now })
            .where(
              and(
                eq(_mailThreads.accountId, a.id),
                eq(_mailThreads.threadId, id),
              ),
            ),
        ]);
      }
      return {
        summary: read.summary,
        content: readerContent(read.content, read.summary),
      };
    }
  }

  /**
   * One thread as the reader opens it (the `mail.thread` value): from the
   * stored body while it holds exactly the thread's messages, else fetched
   * from the provider (foreground). Opening records the thread's neighbours
   * for prefetch. Marks nothing read.
   */
  async function thread(id: string): Promise<MailThreadRead> {
    const { a, read } = await readThread(id, true);
    lastOpened.set(a.id, id);
    prefetches.trigger(a.id);
    return read;
  }

  /**
   * `id`'s current content for work done on it after its enrichment (Mail
   * sorting's model call): the stored body while it holds the thread's
   * messages, else fetched again at speculative priority (the byte budget
   * evicted it) — never an open, no prefetch. The account it was read on is
   * named, so the caller can tell a thread of an account Mail left.
   * `priority: "background"` reads it in the sync tier instead (Mail
   * sorting's held new mail, which must not wait behind old mail's
   * speculative reads). `waiting` is told when the read waits on the
   * provider's own limit (`MailCallOptions.waiting`), so a caller whose work
   * crawls behind the quota can say so.
   */
  async function threadContent(
    id: string,
    opts: {
      priority: "speculative" | "background";
      waiting?: MailCallOptions["waiting"];
    } = {
      priority: "speculative",
    },
  ): Promise<MailThreadRead & { accountId: string }> {
    const base = opts.priority === "background" ? bg : speculative;
    const { a, read } = await readThread(
      id,
      false,
      opts.waiting === undefined ? base : { ...base, waiting: opts.waiting },
    );
    return { ...read, accountId: a.id };
  }

  /**
   * `id`'s subject, for a reader that only names the thread (an id chip): the
   * cached summary while it is current, else the provider's summary — never
   * its body, and not an open (no neighbour prefetch). Null: no such thread.
   * Throws MailThreadUnavailableError as the reader would (not connected, …).
   *
   * One account (v1), so a thread id names no account. With several, this
   * looks the id up in each and throws on an id more than one holds (Gmail's
   * are unique in practice, a 44-bit ms stamp and 20 more bits; a provider
   * whose ids collide puts its account in the body).
   */
  async function threadSubject(id: string): Promise<string | null> {
    try {
      const a = await account();
      return await holding(
        a.id,
        async (hold) =>
          (await currentSummary(a, id, fg, hold))?.subject ?? null,
      );
    } catch (err) {
      throw unavailable(err);
    }
  }

  /**
   * `id`'s current summary and the account it was read on, for a write that
   * acts on what its messages say (Mail's unsubscribe reads the newest
   * received message's list headers): the cached summary while current,
   * else the provider's — never its body, not an open. Null: no such thread.
   * Throws MailThreadUnavailableError as the reader would.
   */
  async function threadSummary(
    id: string,
  ): Promise<{ accountId: string; summary: ThreadSummary } | null> {
    try {
      const a = await account();
      const summary = await holding(a.id, (hold) =>
        currentSummary(a, id, fg, hold),
      );
      return summary === null ? null : { accountId: a.id, summary };
    } catch (err) {
      throw unavailable(err);
    }
  }

  /** One attachment of a message of `id`: its description from the body, its bytes from the provider. */
  async function attachment(
    id: string,
    message: string,
    partId: string,
  ): Promise<MailAttachmentRead> {
    const { a, read } = await readThread(id, false);
    const meta = read.content.messages
      .find((m) => m.id === message)
      ?.attachments.find((x) => x.ref.partId === partId);
    if (meta === undefined) {
      throw new MailThreadUnavailableError(
        "gone",
        `This conversation has no attachment ${partId} on message ${message}.`,
      );
    }
    try {
      return { meta, bytes: await a.provider.getAttachment(meta.ref, fg) };
    } catch (err) {
      throw unavailable(err);
    }
  }

  /**
   * One attachment's bytes by its ref, for work done after a thread was read
   * (Mail sorting's calendar invites): no thread read, no open, at
   * `priority`. Throws MailThreadUnavailableError when Mail no longer serves
   * `accountId`, or as the reader would.
   */
  async function attachmentBytes(
    accountId: string,
    ref: AttachmentRef,
    opts: { priority: "speculative" | "background" },
  ): Promise<Uint8Array> {
    try {
      const a = await account();
      if (a.id !== accountId)
        throw new MailThreadUnavailableError(
          "not-connected",
          `Mail no longer serves the account ${accountId}.`,
        );
      return await a.provider.getAttachment(
        ref,
        opts.priority === "background" ? bg : speculative,
      );
    } catch (err) {
      throw unavailable(err);
    }
  }

  /**
   * The threads whose bodies prefetch wants, most wanted first: the open
   * thread's neighbours in the view it was opened from (the most recently
   * read query holding it), then the Inbox's unread first page — the threads
   * a person is likely to open next. The head of every view read in the last
   * day was a third set until 2026-11-27: on main it made 88 bodies in 7
   * minutes of which 6 were opened (~93% wasted; browsers walking label
   * views on main read views no person was reading), and it is what filled
   * Gmail's background share (task-1795743099-v6pv5z).
   */
  async function prefetchCandidates(a: Account): Promise<string[]> {
    const m = _mailQueryMembers;
    const q = _mailQueries;
    const out = new Set<string>();
    const opened = lastOpened.get(a.id);
    if (opened !== undefined) {
      const [home] = await db
        .select({ queryId: m.queryId, at: m.at })
        .from(m)
        .innerJoin(q, eq(q.queryId, m.queryId))
        .where(and(eq(m.accountId, a.id), eq(m.threadId, opened)))
        .orderBy(desc(q.lastReadAt))
        .limit(1);
      if (home) {
        const near = (newer: boolean) =>
          db
            .select({ threadId: m.threadId })
            .from(m)
            .where(
              and(
                eq(m.queryId, home.queryId),
                newer
                  ? or(
                      gt(m.at, home.at),
                      and(
                        eq(m.at, home.at),
                        sql`${collateC(m.threadId)} < ${opened}`,
                      ),
                    )
                  : or(
                      lt(m.at, home.at),
                      and(
                        eq(m.at, home.at),
                        sql`${collateC(m.threadId)} > ${opened}`,
                      ),
                    ),
              ),
            )
            .orderBy(
              newer ? asc(m.at) : desc(m.at),
              newer ? sql`${collateC(m.threadId)} desc` : collateC(m.threadId),
            )
            .limit(PREFETCH_NEIGHBOURS);
        const [older, newer] = await Promise.all([near(false), near(true)]);
        for (let i = 0; i < PREFETCH_NEIGHBOURS; i++) {
          if (older[i]) out.add(older[i]!.threadId);
          if (newer[i]) out.add(newer[i]!.threadId);
        }
      }
    }
    const mailboxes = await cachedMailboxes(a.id);
    if (mailboxes.length > 0) {
      const inbox = a.definition.compileQuery(
        canonicalizeFilter(
          mailInboxView.where as MailQuery,
          MAIL_QUERY_COLUMNS,
        ) as MailQuery,
        { mailboxes },
      );
      if (inbox.kind === "query") {
        const unread = await db
          .select({ threadId: m.threadId })
          .from(m)
          .innerJoin(q, eq(q.queryId, m.queryId))
          .innerJoin(
            _mailThreads,
            and(
              eq(_mailThreads.accountId, m.accountId),
              eq(_mailThreads.threadId, m.threadId),
            ),
          )
          .where(
            and(
              eq(q.accountId, a.id),
              eq(q.providerQuery, inbox.providerQuery),
              sql`(${_mailThreads.summary}->>'unread')::boolean`,
            ),
          )
          .orderBy(desc(m.at), collateC(m.threadId))
          .limit(PREFETCH_INBOX_PAGE);
        for (const r of unread) out.add(r.threadId);
      }
    }
    return [...out];
  }

  /**
   * The wanted bodies not stored (or stale), most wanted first. A stale
   * summary is skipped: it is re-read when the thread is listed or opened.
   */
  async function prefetchNeed(a: Account): Promise<string[]> {
    const wanted = await prefetchCandidates(a);
    if (wanted.length === 0) return [];
    const rows = await db
      .select({
        threadId: _mailThreads.threadId,
        summary: _mailThreads.summary,
        stale: _mailThreads.stale,
        messageIds: _mailThreadBodies.messageIds,
        // The stored content's schema, not the content itself (bodies run
        // to megabytes): one stored by an older schema is fetched again.
        bodySchema:
          sql`coalesce((${_mailThreadBodies.content}->>'schema')::int, 1)`.mapWith(
            Number,
          ),
      })
      .from(_mailThreads)
      .leftJoin(
        _mailThreadBodies,
        and(
          eq(_mailThreadBodies.accountId, _mailThreads.accountId),
          eq(_mailThreadBodies.threadId, _mailThreads.threadId),
        ),
      )
      .where(
        and(
          eq(_mailThreads.accountId, a.id),
          inArray(_mailThreads.threadId, wanted),
        ),
      );
    const byId = new Map(rows.map((r) => [r.threadId, r]));
    return wanted.filter((id) => {
      const r = byId.get(id);
      if (!r || r.stale) return false;
      return (
        r.messageIds === null ||
        !bodyAnswers(r.messageIds, loadSummary(r.summary)) ||
        !storedContentCurrent({ schema: r.bodySchema })
      );
    });
  }

  /**
   * One prefetch run: at most `perRun` bodies, speculative priority, the
   * most wanted one picked afresh before EACH fetch. A fetch can wait most
   * of a minute for idle quota, so a list picked once at the start goes
   * stale: the neighbours of a thread opened meanwhile would wait behind it,
   * and a body the reader fetched meanwhile would be fetched again.
   */
  async function prefetchRun(accountId: string) {
    const perRun = deps.prefetch?.perRun() ?? 0;
    if (perRun === 0) return;
    const a = await account();
    if (a.id !== accountId) return;
    const tried = new Set<string>();
    for (let i = 0; i < perRun; i++) {
      const next = (await prefetchNeed(a)).find((id) => !tried.has(id));
      if (next === undefined) return;
      tried.add(next);
      // The rows on screen still to enrich go first (`screenFirst`); then
      // the most wanted body is picked again, as it may have moved.
      if (screenPending(a.id)) {
        tried.delete(next);
        i--;
        await screenFirst(a.id);
        continue;
      }
      await fetchBody(a, next, speculative);
    }
  }

  const prefetches = createKeyedCoalescer<string>({
    name: "mail-cache-prefetch",
    rootEntry: "mail-cache:prefetch",
    run: (accountId) => background("prefetch", () => prefetchRun(accountId))(),
  });

  // ── the served answers ──────────────────────────────────────────────────

  /**
   * `read.signal` aborts once nobody is owed the window (every view of it
   * left while it was filling): the fill stops at its next provider call,
   * keeping every batch it committed, so the quota goes to the view the
   * person is on (task-1795724905-sk9a06).
   *
   * Only a reader's read starts a sync step (`read.cause`; a direct call is a
   * reader's), never the re-read of an open window on a change: the change
   * was often a step's own notify, and a step that fails after notifying (its
   * mailbox relist down) then started itself again through the windows it
   * re-read, for as long as it failed.
   */
  async function window(
    w: MailWindowQuery,
    read?: Pick<LiveSourceRead, "signal"> & Partial<LiveSourceRead>,
  ): Promise<MailThreadRow[]> {
    const signal = read?.signal;
    // A provider call held by its quota tells the view's readers so: they
    // read "waiting on …", not a bare spinner (live's `LiveSourceRead.wait`).
    const waiting = read?.wait;
    const catchUpAfter = (accountId: string) => {
      if (read?.cause !== "change") catchUps.trigger(accountId);
    };
    const a = await account();
    const mailboxes = await mailboxesOf(a);
    const split = splitWindowWhere(w);
    if (split.kind === "mixed") {
      throw deps.refuse(
        "filter-refused",
        `One rule mixes the mail provider's own columns with the ones Mail derives itself (bundle, needs you, sorting) under one "or" (${split.columns.join(", ")}); put them in separate rules.`,
      );
    }
    const { provider: canonical, residual } = split;
    const compiled = a.definition.compileQuery(canonical as MailQuery, {
      mailboxes,
    });
    if (compiled.kind === "refused") {
      const r = compiled.refusal;
      throw deps.refuse(
        "filter-refused",
        `${r.message} (rule: ${r.column} ${r.op}, ${r.reason})`,
      );
    }
    if (compiled.kind === "nothing") return [];
    const fromCandidates = await candidateRows(a.id, split);
    if (fromCandidates !== null) {
      const rows = await rowsOfPicked(
        a,
        candidateWindow(fromCandidates, w),
        {},
        true,
      );
      catchUpAfter(a.id);
      prefetches.trigger(a.id);
      return rows;
    }
    const qr0 = await queryRow(a, compiled.providerQuery, canonical);
    const queryId = qr0.queryId;
    const lockOpts = signal === undefined ? undefined : { signal };
    // Answered under the query's COVERAGE lock (the coverage it reads is the
    // one its rows come from: the summary cap cuts coverage under this lock),
    // never under its fill lock: a read the coverage answers does not wait on
    // another read's fill, whose provider calls may wait on Gmail's quota
    // (report-1795721325-z5j6zz). Short of rows, it fills, then answers
    // again; the cap may cut the coverage between the two, so it is bounded.
    let out = await answerCovered();
    for (let round = 1; out === null; round++) {
      if (round > FILL_ROUNDS_MAX) {
        throw new Error(
          `mail cache: query ${queryId} still short of the window after ${FILL_ROUNDS_MAX} fills (members left its coverage after each: the summary cap's cut, or triage and sync removing rows)`,
        );
      }
      await fillMutex.run(String(queryId), fillShort, lockOpts);
      out = await answerCovered();
    }
    const { qr, rows } = out;
    catchUpAfter(a.id);
    prefetches.trigger(a.id);
    if (qr.verifiedCursor !== a.cursor) relists.trigger(qr.queryId);
    return rows;

    /** The window from coverage, under its lock; null when coverage does not answer it whole. */
    function answerCovered() {
      return queryMutex.run(
        String(queryId),
        async () => {
          const covered = await queryById(queryId);
          if ((await missing(covered, w, residual)) > 0) return null;
          return { qr: covered, rows: await answer(a, covered, w, residual) };
        },
        lockOpts,
      );
    }

    /**
     * The query filled until it answers `w`, under its fill lock: a fill
     * another read ran meanwhile may have covered `w` already.
     */
    async function fillShort(): Promise<void> {
      const current = await queryById(queryId);
      if ((await missing(current, w, residual)) === 0) return;
      // Left while it waited: nothing to fill for.
      signal?.throwIfAborted();
      const uncovered = current.floorAt === null && !current.exhausted;
      await orRefuse("this view", () =>
        fill(
          a,
          queryId,
          (q) => missing(q, w, residual),
          { ...fg, signal, waiting },
          // The open-ended page past rows its reader has (`after`, no
          // `until`): growth — never a bounded page re-read in the middle. Its steps
          // that add no row go at speculative priority — only the minute's
          // idle quota, behind every open, view switch and sync step — and
          // stop when the list's end leaves the screen (live releases the
          // page, `signal`). The first page of a view stays foreground.
          w.after !== undefined && w.until === undefined
            ? "speculative"
            : undefined,
        ),
      );
      // The fill processed more of the query: a fold head drawn on another
      // page (a folded window over it was read) now stands for more mail.
      if (foldMemo.has(queryId)) notifyThreads();
      if (!uncovered) return;
      // Listed from the head just now: the provider's answer as of (at least)
      // the cursor its summaries are current at.
      await queryMutex.run(String(queryId), async () => {
        await db
          .update(_mailQueries)
          .set({ verifiedCursor: a.cursor })
          .where(eq(_mailQueries.queryId, queryId));
      });
    }
  }

  /**
   * The window from what the cache already holds — no provider call, not
   * even the connection check (a token refresh can reach Google), and no
   * write: the one account the cache holds for the provider, its cached
   * mailboxes, the query's coverage. `{ held: false }` whenever any of them
   * is missing or coverage does not answer the window whole. What a boot
   * preload reads (`preloadWindows`). Not checking the connection, it
   * answers for the account the cache last served: after a disconnect, or a
   * switch to another Google account, those stored rows show for the instant
   * until the live read (`window`) refuses `not-connected` or drops that
   * account's cache and answers the new one.
   */
  async function held(
    w: MailWindowQuery,
  ): Promise<{ held: true; rows: MailThreadRow[] } | { held: false }> {
    const held = await heldAccountRow(eligibleProviders());
    if (held === null || held.row.cursor === null) return { held: false };
    const { row, definition } = held;
    const mailboxes = await cachedMailboxes(row.id);
    if (mailboxes.length === 0) return { held: false };
    const split = splitWindowWhere(w);
    if (split.kind === "mixed") return { held: false };
    const { provider: canonical, residual } = split;
    const compiled = definition.compileQuery(canonical as MailQuery, {
      mailboxes,
    });
    if (compiled.kind === "refused") return { held: false };
    if (compiled.kind === "nothing") return { held: true, rows: [] };
    const a: Pick<Account, "id"> = { id: row.id };
    const fromCandidates = await candidateRows(row.id, split);
    if (fromCandidates !== null) {
      return {
        held: true,
        rows: await rowsOfPicked(
          a,
          candidateWindow(fromCandidates, w),
          {},
          false,
        ),
      };
    }
    const [qr] = await db
      .select()
      .from(_mailQueries)
      .where(
        and(
          eq(_mailQueries.accountId, row.id),
          eq(_mailQueries.providerQuery, compiled.providerQuery),
        ),
      );
    if (!qr || (await missing(qr, w, residual)) > 0) return { held: false };
    return { held: true, rows: await answer(a, qr, w, residual, false) };
  }

  /**
   * Which of these open windows a change to `ids` reached (`mail.threads`'
   * `touched`): a changed thread that is now a member of the window's query
   * inside its range — after its `after` cut, up to its `until`, and no
   * further than `end` (the furthest last row its full answers reached; null:
   * it reaches the range's end). The live layer already re-reads a window
   * whose answers held a changed thread (it left, or changed in place) and
   * asks about the rest only. Conservative where the
   * cache cannot say from its members alone: a window it holds no query for,
   * whose filter it cannot compile, or with a residual (a member in range is
   * reached whether or not it passes) reads as reached. One members query for
   * every window. Without it, every thread change — an enrichment, a sort, a
   * triage op's confirmation — re-read every open window: 9 of 10 recomputes
   * changed nothing (report-1796235840-dq2qk4).
   */
  async function touched(
    ids: readonly string[],
    windows: readonly { q: MailWindowQuery; end: MailThreadRow | null }[],
  ): Promise<boolean[]> {
    const reached = windows.map(() => true);
    const held = await heldAccountRow(eligibleProviders());
    if (held === null || ids.length === 0) return reached;
    const { row, definition } = held;
    const mailboxes = await cachedMailboxes(row.id);
    if (mailboxes.length === 0) return reached;
    const queryOf = windows.map((w): string | null | "nothing" => {
      const split = splitWindowWhere(w.q);
      if (split.kind === "mixed") return null;
      // Answered from candidates, not members: reached (re-read). A fold's
      // too: a change to any member of a value may move its head, or its
      // count on the head's row, wherever that row is.
      if (candidateAnswerable(split) || namesFold(split.residual)) return null;
      const compiled = definition.compileQuery(split.provider as MailQuery, {
        mailboxes,
      });
      if (compiled.kind === "refused") return null;
      if (compiled.kind === "nothing") return "nothing";
      return compiled.providerQuery;
    });
    const providerQueries = [
      ...new Set(
        queryOf.filter((x): x is string => x !== null && x !== "nothing"),
      ),
    ];
    const m = _mailQueryMembers;
    const q = _mailQueries;
    const members =
      providerQueries.length === 0
        ? []
        : await db
            .select({
              providerQuery: q.providerQuery,
              threadId: m.threadId,
              at: m.at,
            })
            .from(q)
            .leftJoin(
              m,
              and(
                eq(m.queryId, q.queryId),
                sql`${m.threadId} = any(${sql.param([...ids])}::text[])`,
              ),
            )
            .where(
              and(
                eq(q.accountId, row.id),
                sql`${q.providerQuery} = any(${sql.param(providerQueries)}::text[])`,
              ),
            );
    // A query the cache holds, with its changed members (none: `[]`).
    const byQuery = new Map<string, { at: Date; id: string }[]>();
    for (const r of members) {
      const list = byQuery.get(r.providerQuery) ?? [];
      byQuery.set(r.providerQuery, list);
      if (r.threadId !== null && r.at !== null) {
        list.push({ at: r.at, id: r.threadId });
      }
    }
    return windows.map((w, i) => {
      const pq = queryOf[i]!;
      if (pq === "nothing") return false;
      if (pq === null) return true;
      const changed = byQuery.get(pq);
      if (changed === undefined) return true;
      const end = w.end === null ? null : { at: w.end.date, id: w.end.id };
      const after = w.q.after ? cutOf(w.q.after) : null;
      const until = w.q.until ? cutOf(w.q.until) : null;
      return changed.some(
        (k) =>
          (after === null || precedes(after, k)) &&
          (until === null || !precedes(until, k)) &&
          (end === null || !precedes(end, k)),
      );
    });
  }

  /**
   * The threads of `ids` (a point read: `mail.threads`' `{ ids }`), on
   * demand like every read of the cache: one not cached is read from the
   * provider and stored, so a surface naming a thread by id (a parcel's
   * mails) never gets an empty answer it would take for "none". A thread
   * gone at the provider is absent; offline, an uncached one refuses
   * (`offline-not-cached`).
   */
  async function rows(ids: readonly string[]): Promise<MailThreadRow[]> {
    const a = await account();
    if (ids.length === 0) return [];
    const summaries = await holding(a.id, async (hold) => {
      // Held before it is read: the summary cap never drops one between
      // this read and the answer.
      await hold.add(ids);
      const found = await db
        .select({
          threadId: _mailThreads.threadId,
          summary: _mailThreads.summary,
        })
        .from(_mailThreads)
        .where(
          and(
            eq(_mailThreads.accountId, a.id),
            inArray(_mailThreads.threadId, [...ids]),
          ),
        );
      const cached = new Set(found.map((r) => r.threadId));
      const missing = ids.filter((id) => !cached.has(id)).map(threadIdKind.key);
      const fetched =
        missing.length === 0
          ? []
          : [
              ...(
                await orRefuse("the threads", () =>
                  fetchSummaries(a, missing, fg, hold),
                )
              ).values(),
            ];
      return [...found.map((r) => loadSummary(r.summary)), ...fetched];
    });
    const derived = await derivedOf(a.id, summaries);
    const enr = await enrichmentsOf(a.id, summaries, {}, derived);
    return summaries.map((s) =>
      rowOf(s, s.lastMessageAt, enr.get(s.id), derived.get(s.id)),
    );
  }

  async function mailboxes(): Promise<MailMailboxRow[]> {
    const a = await account();
    return (await mailboxesOf(a)).map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      kind: m.kind,
      parentId: m.parentId,
      threadsTotal: m.counts?.threads ?? null,
      threadsUnread: m.counts?.unread ?? null,
      color: m.color,
    }));
  }

  /**
   * One sync step of every account the cache holds (v1: one) — the change
   * signal's entry (the fallback tick, the idle job). An account never read
   * (no cursor) has nothing to catch up. (When the connected account is
   * another address, the step is `account()`'s: the old cache is dropped
   * and the new account's row made, as any read would.)
   */
  async function sync(): Promise<void> {
    const held = await db
      .select({ id: _mailAccounts.id })
      .from(_mailAccounts)
      .where(isNotNull(_mailAccounts.cursor));
    // The step is its own root entry (`bg mail-cache:sync`): the coalescer
    // names this wait (`coalesce:mail-cache-catch-up`), so it is never the
    // caller's own time.
    for (const r of held) await catchUps.run(r.id);
  }

  /**
   * `mail.account-status`, read from the account row alone: the connection
   * as the last sync step found it (no connection read here — it has no
   * change signal; the next step, at the latest the next reader's read or tick,
   * records a reconnect or a revocation).
   */
  async function status(): Promise<MailAccountStatus> {
    const held = await heldAccountRow(eligibleProviders());
    if (held === null || held.row.cursor === null) return { kind: "none" };
    const { row, definition } = held;
    const f = row.syncFailure;
    if (f?.kind === "not-connected") {
      return {
        kind: "not-connected",
        address: row.address,
        message: f.message,
      };
    }
    return {
      kind: "account",
      address: row.address,
      providerId: definition.id,
      connection: f?.kind === "offline" ? "offline" : "connected",
      changeSignal: deps.changeSignal(definition),
      mailboxColors:
        definition.capabilities.mailboxColors === null
          ? null
          : {
              palette: [...definition.capabilities.mailboxColors.palette],
              clearable: definition.capabilities.mailboxColors.clearable,
            },
      syncedAt: row.syncedAt?.toISOString() ?? null,
      syncFailure:
        f === null
          ? null
          : { at: f.at, kind: f.kind, message: f.message, dial: f.dial },
    };
  }

  // ── triage (design §6) ──────────────────────────────────────────────────

  /**
   * Applies `op` to threads `ids` — the cache first, the provider after:
   * each thread's summary is rewritten as the op leaves it (`applyMailOp`
   * per message, the same reducer the browser predicts with), every locally
   * maintained query re-checked on it (a thread archived leaves the Inbox,
   * enters Done), every provider-evaluated query holding it unverified (its
   * next read re-lists it), the windows notified — and the provider's write
   * handed to the durable queue (`deps.enqueueOp`), which retries it through
   * an outage and, should it fail for good, re-reads the threads from the
   * provider (`restoreThreads`): the provider's state is the truth.
   *
   * A thread not cached is read first (its messages are what the write acts
   * on); one gone at the provider is skipped. A thread whose lock refuses the
   * op (`mailOpLocked`: a locked thread's Done, its `locked` column read from
   * the row derivers) is left as it was — never pending, written or queued —
   * and answered in `locked`, whichever path sent the op.
   */
  async function apply(
    ids: readonly string[],
    op: MailThreadOp,
  ): Promise<MailOpApplied> {
    const a = await account();
    // Held for the whole op (read, predicted, then pending — which the
    // summary cap skips too): the cap never deletes a thread it acts on.
    return holding(a.id, async (hold) => {
      await hold.add(ids);
      return applyHeld(a, ids, op, hold);
    });
  }

  /**
   * One op on a whole fold: every processed member of `fold` in the query
   * `where` reads (the base query a folded window folds, the Inbox) whose
   * date is at or before `through` — the head's date the user saw, so mail
   * arriving meanwhile is left — exactly what that head counts
   * (`foldsOf`). Through `apply` 1,000 threads at a time (locked ones
   * kept, answered in `locked`), the undos of every batch as one.
   */
  async function applyFold(
    target: { where: Filter | undefined; fold: string; through: Date },
    op: MailThreadOp,
  ): Promise<MailOpApplied> {
    const a = await account();
    const mailboxes = await mailboxesOf(a);
    const split = splitWindowWhere({ limit: 0, where: target.where });
    if (split.kind === "mixed" || split.residual !== undefined) {
      throw deps.refuse(
        "filter-refused",
        "A fold's op names the base query it folds (the provider's own columns only), not a residual.",
      );
    }
    const compiled = a.definition.compileQuery(split.provider as MailQuery, {
      mailboxes,
    });
    if (compiled.kind === "refused") {
      const r = compiled.refusal;
      throw deps.refuse(
        "filter-refused",
        `${r.message} (rule: ${r.column} ${r.op}, ${r.reason})`,
      );
    }
    if (compiled.kind === "nothing") return { undo: [], locked: [] };
    const qr = await queryRow(a, compiled.providerQuery, split.provider);
    const entry = (await foldsOf(a.id, qr)).byValue.get(target.fold);
    const ids = (entry?.members ?? [])
      .filter((m) => m.at.getTime() <= target.through.getTime())
      .map((m) => m.id);
    const out: MailOpApplied = { undo: [], locked: [] };
    for (let i = 0; i < ids.length; i += APPLY_BATCH_MAX) {
      const r = await apply(ids.slice(i, i + APPLY_BATCH_MAX), op);
      out.undo.push(...r.undo);
      out.locked.push(...r.locked);
    }
    return out;
  }

  async function applyHeld(
    a: Account,
    ids: readonly string[],
    op: MailThreadOp,
    hold: SummaryHold,
  ): Promise<MailOpApplied> {
    const cachedIds = new Set(
      (
        await db
          .select({ threadId: _mailThreads.threadId })
          .from(_mailThreads)
          .where(
            and(
              eq(_mailThreads.accountId, a.id),
              inArray(_mailThreads.threadId, [...ids]),
            ),
          )
      ).map((r) => r.threadId),
    );
    const missing = ids
      .filter((id) => !cachedIds.has(id))
      .map(threadIdKind.key);
    if (missing.length > 0) {
      await orRefuse("the threads", () => fetchSummaries(a, missing, fg, hold));
    }
    const locked = await lockedAgainst(a, ids, op);
    const takes = ids.filter((id) => !locked.has(id));
    const undo = takes.length === 0 ? [] : await applyTaken(a, takes, op);
    return { undo, locked: ids.filter((id) => locked.has(id)) };
  }

  /**
   * The threads of `ids` whose lock refuses `op` (`mailOpLocked`), by the
   * derived `locked` column of each as the cache holds it. Only an op a lock
   * can refuse reads it.
   */
  async function lockedAgainst(
    a: Account,
    ids: readonly string[],
    op: MailThreadOp,
  ): Promise<Set<string>> {
    if (!mailOpLocked(op, true)) return new Set();
    const rows = await db
      .select({ summary: _mailThreads.summary })
      .from(_mailThreads)
      .where(
        and(
          eq(_mailThreads.accountId, a.id),
          inArray(_mailThreads.threadId, [...ids]),
        ),
      );
    const derived = await derivedOf(
      a.id,
      rows.map((r) => loadSummary(r.summary)),
    );
    return new Set(
      [...derived]
        .filter(([, d]) => mailOpLocked(op, d.locked))
        .map(([id]) => id),
    );
  }

  /** `apply` on threads the op takes (none locked against it), all cached: the ops undoing it. */
  async function applyTaken(
    a: Account,
    ids: readonly string[],
    op: MailThreadOp,
  ): Promise<MailOpUndo[]> {
    // Pending from here until the provider holds it: every summary the
    // cache writes for these threads meanwhile (a sync step, a fill) has the
    // op laid over it, so a re-read of the provider's pre-op state never
    // undoes the prediction.
    const opId = crypto.randomUUID();
    for (const id of ids) {
      pendingOps.set(id, [...(pendingOps.get(id) ?? []), { opId, op }]);
    }
    try {
      // The prediction and the threads as they were, read and written in
      // one transaction with the rows locked: a sync step's upsert of the
      // same thread waits, then lays the pending op over what it read.
      const { before, after } = await db.transaction(async (tx) => {
        const rows = await tx
          .select({
            threadId: _mailThreads.threadId,
            summary: _mailThreads.summary,
          })
          .from(_mailThreads)
          .where(
            and(
              eq(_mailThreads.accountId, a.id),
              inArray(_mailThreads.threadId, [...ids]),
            ),
          )
          .orderBy(asc(_mailThreads.threadId))
          .for("update");
        const before = rows.map((r) => loadSummary(r.summary));
        const after = before.map((s) => predictSummary(s, op));
        // A summary stored by an older schema lacks what it adds: the
        // prediction is stored in the current schema, so it is marked stale
        // too (re-read on its next listing or open), never taken as current.
        const old = new Set(
          rows
            .filter((r) => !storedSchemaCurrent(r.summary))
            .map((r) => r.threadId),
        );
        for (const s of after) {
          await tx
            .update(_mailThreads)
            .set({
              summary: storeSummary(s),
              ...(old.has(s.id) ? { stale: true } : {}),
            })
            .where(
              and(
                eq(_mailThreads.accountId, a.id),
                eq(_mailThreads.threadId, s.id),
              ),
            );
        }
        return { before, after };
      });
      if (after.length === 0) {
        dropPending(opId);
        return [];
      }
      // Queued before anything is shown: a write the queue refused is a
      // failed request (the browser says so), never a prediction alone.
      await deps.enqueueOp({
        accountId: a.id,
        opId,
        op,
        targets: before.map((s) => ({
          thread: s.id,
          messages: s.messages.map((m) => m.id),
        })),
      });
      await recheckMembership(a, after);
      notifyThreads(after.map((s) => s.id));
      return undoMailOp(
        op,
        before.map((s) => ({
          id: s.id,
          facts: { mailboxes: s.mailboxes, unread: s.unread },
        })),
      );
    } catch (err) {
      dropPending(opId);
      throw err;
    }
  }

  /** Ops written to the cache whose provider write has not landed yet, per thread, oldest first. */
  const pendingOps = new Map<string, { opId: string; op: MailThreadOp }[]>();

  function dropPending(opId: string): void {
    for (const [id, list] of pendingOps) {
      const rest = list.filter((p) => p.opId !== opId);
      if (rest.length === 0) pendingOps.delete(id);
      else pendingOps.set(id, rest);
    }
  }

  /** A summary read from the provider, with the ops still pending on it laid over. */
  function withPending(s: ThreadSummary): ThreadSummary {
    const list = pendingOps.get(s.id);
    if (list === undefined) return s;
    return list.reduce((acc, p) => predictSummary(acc, p.op), s);
  }

  /** A summary as `op` leaves it: each message's facts, then the thread's unions. */
  function predictSummary(s: ThreadSummary, op: MailThreadOp): ThreadSummary {
    const messages = s.messages.map((m) => {
      const next = applyMailOp(
        { mailboxes: m.mailboxes as string[], unread: m.unread },
        op,
      );
      return {
        ...m,
        mailboxes: next.mailboxes as MailboxId[],
        unread: next.unread,
      };
    });
    return {
      ...s,
      messages,
      mailboxes: [...new Set(messages.flatMap((m) => m.mailboxes))],
      unread: messages.some((m) => m.unread),
    };
  }

  /**
   * Re-checks membership after the cache itself moved threads: every
   * verified locally maintained query re-decided per message on them (in or
   * out, its cursor kept — the provider has not reported this yet, and its
   * report re-checks again), an unverified one only left (a thread enters it
   * through its re-list); every other query holding one unverified.
   * Measured before this was lock-free: a label click waited 43.6 s on the
   * Done view's cold fill holding the query's lock.
   */
  async function recheckMembership(a: Account, list: ThreadSummary[]) {
    const ids = list.map((s) => s.id);
    const queries = await db
      .select()
      .from(_mailQueries)
      .where(eq(_mailQueries.accountId, a.id));
    const held = await db
      .selectDistinct({ queryId: _mailQueryMembers.queryId })
      .from(_mailQueryMembers)
      .where(
        and(
          eq(_mailQueryMembers.accountId, a.id),
          inArray(_mailQueryMembers.threadId, ids),
        ),
      );
    const holding = new Set(held.map((r) => r.queryId));
    const stale = queries
      .filter((q) => !q.locallyMaintained && holding.has(q.queryId))
      .map((q) => q.queryId);
    if (stale.length > 0) {
      await db
        .update(_mailQueries)
        .set({ verifiedCursor: null })
        .where(inArray(_mailQueries.queryId, stale));
    }
    // NOT under the query's coverage lock: each write below is one
    // idempotent statement, and a click must not queue behind a fill's
    // batches (a click waited 43.6 s on a cold fill when the lock was held
    // across its provider calls). The one
    // race left — a fill that read a thread's summary before the prediction
    // re-adding it after this — is undone by the provider's own report of
    // the write: the next sync step re-checks the thread under the lock.
    for (const q of queries) {
      if (!q.locallyMaintained) continue;
      const filter =
        q.filter === null
          ? undefined
          : (decodeFilter(q.filter, MAIL_QUERY_COLUMNS) as Filter);
      const enter: { threadId: string; at: Date }[] = [];
      const leave: string[] = [];
      for (const s of list) {
        const at = localMatchAt(s, filter);
        // Unverified, a thread still enters only through its re-list. It
        // leaves at once whatever the query's state: a thread the op took
        // out of the query can be no member of it, and kept until the
        // re-list lands it stays drawn with the action it no longer has.
        if (q.verifiedCursor === null) {
          if (at === null) leave.push(s.id);
          continue;
        }
        if (at !== null && covers(a.definition, q, s.messages, at)) {
          enter.push({ threadId: s.id, at });
        } else leave.push(s.id);
      }
      await writeAtomically(db, [
        enter.length === 0
          ? null
          : db
              .insert(_mailQueryMembers)
              .values(
                enter.map((e) => ({
                  queryId: q.queryId,
                  accountId: a.id,
                  ...e,
                })),
              )
              .onConflictDoUpdate({
                target: [_mailQueryMembers.queryId, _mailQueryMembers.threadId],
                set: { at: sql`excluded.at` },
              }),
        leave.length === 0
          ? null
          : db
              .delete(_mailQueryMembers)
              .where(
                and(
                  eq(_mailQueryMembers.queryId, q.queryId),
                  inArray(_mailQueryMembers.threadId, leave),
                ),
              ),
      ]);
    }
  }

  /**
   * The durable half of `apply` (the `mail.apply-op` job): the provider's
   * write. Offline throws (the job retries). An op for an account the cache
   * no longer serves (another mailbox connected since) is dropped.
   */
  async function applyAtProvider(job: MailOpJob): Promise<void> {
    try {
      await writeAtProvider(job);
    } catch (err) {
      // Offline or the grant: retried (the queue's attempts). Anything else
      // the provider refused will be refused again: not retried, so it does
      // not hold every later op (the queue is serial).
      if (
        err instanceof MailUnreachableError ||
        err instanceof MailNotConnectedError
      )
        throw err;
      throw new NonRetryableError(
        `mail: the provider refused ${job.op.kind}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    dropPending(job.opId);
  }

  async function writeAtProvider(job: MailOpJob): Promise<void> {
    const a = await account();
    if (a.id !== job.accountId) return;
    const targets: MailWriteTarget[] = job.targets.map((t) => ({
      thread: threadIdKind.key(t.thread),
      messages: t.messages.map(toMessageId),
    }));
    const op = job.op;
    const p = a.provider;
    switch (op.kind) {
      case "archive":
        return p.archive(targets, fg);
      case "move-to-inbox":
        return p.moveToInbox(targets, fg);
      case "trash":
        return p.trash(targets, fg);
      case "read":
        return p.setFlags(targets, { unread: op.unread }, fg);
      case "spam":
      case "not-spam":
      case "labels": {
        const { add, remove } = mailOpMoves(op);
        return p.setMailboxes(
          targets,
          { add: add as MailboxId[], remove: remove as MailboxId[] },
          fg,
        );
      }
    }
  }

  /**
   * A triage op that failed for good: its threads re-read from the provider
   * (the truth), their membership re-checked and the windows notified — the
   * prediction gives way to what the provider holds.
   */
  async function restoreThreads(job: MailOpJob): Promise<void> {
    dropPending(job.opId);
    const ids = job.targets.map((t) => t.thread);
    // Database only (it must work offline, the likely reason it gave up):
    // the threads stale (re-read on their next listing or open), the
    // queries unverified (re-listed on their next read).
    await db
      .update(_mailThreads)
      .set({ stale: true })
      .where(
        and(
          eq(_mailThreads.accountId, job.accountId),
          inArray(_mailThreads.threadId, ids),
        ),
      );
    // Every query unverified, not only those holding the threads: the
    // prediction took them out of some (the Inbox an archive left), and only
    // a re-list says where they are. Rare (an op the queue gave up on), and
    // each re-list is one list call on that query's next read.
    await db
      .update(_mailQueries)
      .set({ verifiedCursor: null })
      .where(eq(_mailQueries.accountId, job.accountId));
    notifyThreads(ids);
  }

  // ── labels (mailboxes the user makes) ──────────────────────────────────

  /**
   * Makes the label at `path` ("Travel/Ski 2027"): each missing level created
   * under the one before it, the existing ones kept; the mailboxes relisted.
   * Answers the last level's id.
   */
  async function createLabel(
    spec: { path: string } | { name: string; parentId: string },
  ): Promise<MailboxId> {
    const a = await account();
    if ("parentId" in spec) {
      // Under a known parent, by its id: the provider builds the full name
      // (a parent's own name may hold a "/" — a Gmail root named "a/b").
      const made = await a.provider.createMailbox(
        { name: spec.name.trim(), parentId: spec.parentId as MailboxId },
        fg,
      );
      await relistMailboxes(a, fg);
      return made.id;
    }
    const path = spec.path;
    const names = path
      .split("/")
      .map((n) => n.trim())
      .filter((n) => n !== "");
    if (names.length === 0) throw new Error("mail: a label needs a name");
    const all = await mailboxesOf(a);
    let parent: MailboxId | null = null;
    for (const name of names) {
      const existing = all.find(
        (m) => m.kind === "user" && m.parentId === parent && m.name === name,
      );
      if (existing) {
        parent = existing.id;
        continue;
      }
      const made = await a.provider.createMailbox(
        { name, parentId: parent },
        fg,
      );
      all.push(made);
      parent = made.id;
    }
    await relistMailboxes(a, fg);
    return parent!;
  }

  /**
   * A label's own name, its parent, or its colour — one at a time (the
   * provider's three writes), then the mailboxes relisted. A colour must be
   * one of the provider's palette (by its background).
   */
  async function updateLabel(
    id: string,
    change: MailLabelChange,
  ): Promise<void> {
    const a = await account();
    const mailbox = id as MailboxId;
    switch (change.kind) {
      case "rename":
        await a.provider.renameMailbox(mailbox, change.name.trim(), fg);
        break;
      case "move":
        await a.provider.moveMailbox(
          mailbox,
          change.parentId as MailboxId | null,
          fg,
        );
        break;
      case "color": {
        const colors = a.definition.capabilities.mailboxColors;
        if (colors === null) {
          throw new MailRefusedError(
            `${a.definition.label} labels have no colours`,
          );
        }
        if (change.background === null) {
          if (!colors.clearable) {
            throw new MailRefusedError(
              `a ${a.definition.label} label's colour cannot be cleared`,
            );
          }
          await a.provider.setMailboxColor(mailbox, null, fg);
          break;
        }
        const want = change.background.toLowerCase();
        const pair = colors.palette.find((c) => c.background === want);
        if (pair === undefined) {
          throw new MailRefusedError(
            `${change.background} is not one of ${a.definition.label}'s label colours`,
          );
        }
        await a.provider.setMailboxColor(mailbox, pair, fg);
        break;
      }
    }
    await relistMailboxes(a, fg);
  }

  /** Deletes a label: its sub-labels move up to its parent; threads keep their other labels. */
  async function deleteLabel(id: string): Promise<void> {
    const a = await account();
    await a.provider.deleteMailbox(id as MailboxId, fg);
    await relistMailboxes(a, fg);
  }

  /**
   * The account mail is written from (compose: drafts and sends) — its id,
   * address and provider — as a read names it: refused `not-connected`, and
   * offline the account the cache holds (whose provider calls then fail
   * `MailUnreachableError`, so a send waits in the outbox). `writtenFrom`:
   * the account a draft was written from (null: a new one) — a draft of an
   * account Mail is no longer on (its provider switched) is refused
   * `MailNotConnectedError`, never sent or mirrored through another account.
   */
  async function sender(writtenFrom: string | null): Promise<MailSender> {
    const a = await account();
    if (writtenFrom !== null && writtenFrom !== a.id) {
      throw new MailNotConnectedError(
        `This draft was written from another mail account (${writtenFrom}) than the one Mail reads now (${a.id}).`,
        true,
      );
    }
    const [row] = await db
      .select({ address: _mailAccounts.address })
      .from(_mailAccounts)
      .where(eq(_mailAccounts.id, a.id));
    if (!row) throw new Error(`mail cache: account ${a.id} has no row`);
    return { accountId: a.id, address: row.address, provider: a.provider };
  }

  /**
   * How far the cache has checked a view's question (`mail.coverage`): the
   * date its listing reached (`checkedBack`, null before any), whether it
   * reached the provider's end, how many threads it holds, and how many of
   * them a folded view (its residual names `foldHead`) draws inside a fold
   * row rather than on their own. What a list's end line says while it
   * grows, pauses or ends. Postgres only — no connection check, no provider
   * call (like `held`); `none` when the cache holds no account or cannot
   * place the question.
   */
  async function coverage(where: Filter | undefined): Promise<MailCoverage> {
    const heldRow = await heldAccountRow(eligibleProviders());
    if (heldRow === null) return { kind: "none" };
    const { row, definition } = heldRow;
    const mailboxes = await cachedMailboxes(row.id);
    if (mailboxes.length === 0) return { kind: "none" };
    const split = splitWindowWhere({ limit: 1, where });
    if (split.kind === "mixed") return { kind: "none" };
    const { provider: canonical, residual } = split;
    const compiled = definition.compileQuery(canonical as MailQuery, {
      mailboxes,
    });
    if (compiled.kind === "refused") return { kind: "none" };
    const whole = (threads: number): MailCoverage => ({
      kind: "covered",
      checkedBack: null,
      exhausted: true,
      threads,
      bundled: 0,
    });
    if (compiled.kind === "nothing") return whole(0);
    // A residual answered from its cached candidates is whole already.
    const fromCandidates = await candidateRows(row.id, split);
    if (fromCandidates !== null) return whole(fromCandidates.length);
    const [qr] = await db
      .select()
      .from(_mailQueries)
      .where(
        and(
          eq(_mailQueries.accountId, row.id),
          eq(_mailQueries.providerQuery, compiled.providerQuery),
        ),
      );
    if (!qr) {
      return {
        kind: "covered",
        checkedBack: null,
        exhausted: false,
        threads: 0,
        bundled: 0,
      };
    }
    const [n] = await db
      .select({ n: sql`count(*)::int`.mapWith(Number) })
      .from(_mailQueryMembers)
      .where(eq(_mailQueryMembers.queryId, qr.queryId));
    let bundled = 0;
    if (namesColumn(residual, "foldHead")) {
      const folds = await foldsOf(row.id, qr);
      for (const e of folds.byValue.values()) bundled += e.members.length;
    }
    const slack = definition.capabilities.listOrderSlackMs;
    return {
      kind: "covered",
      checkedBack:
        qr.floorAt === null
          ? null
          : new Date(qr.floorAt.getTime() - slack).toISOString(),
      exhausted: qr.exhausted,
      threads: n?.n ?? 0,
      bundled,
    };
  }

  return {
    coverage,
    /** The account's provider as last resolved (null before the first read): its push is the change signal. */
    currentProvider: (): MailProviderDefinition | null => current,
    /**
     * The account Mail reads now (its connection checked): what another
     * plugin's own rows about it are keyed by (a pin).
     */
    accountId: async (): Promise<string> => (await account()).id,
    sender,
    apply,
    applyFold,
    applyAtProvider,
    restoreThreads,
    createLabel,
    updateLabel,
    deleteLabel,
    window,
    held,
    count,
    correspondents,
    rows,
    touched,
    mailboxes,
    thread,
    threadContent,
    threadSubject,
    threadSummary,
    attachment,
    attachmentBytes,
    sync,
    status,
    shown,
    enrichmentState,
    /**
     * A deriver's answers moved outside a summary write (a setting it reads
     * changed): every open window re-reads (`ids`: only these threads).
     */
    derivedChanged: (ids?: readonly string[]) => notifyThreads(ids),
    /** Test seams: run a catch-up / settle the background work. */
    catchUp: async () => catchUps.run((await account()).id),
    settled: async () => {
      const a = await account();
      await catchUps.settled(a.id);
    },
    relistSettled: (queryId: number) => relists.settled(queryId),
    /** Test seam: one summary-cap sweep, run now. */
    enforceSummaryCap: async () => summaryEvictions.run((await account()).id),
    prefetchSettled: async () => {
      const a = await account();
      await prefetches.settled(a.id);
    },
    /** Test seam: resolves once the account's enrichment run (and any trailing one) ended. */
    enrichSettled: async () => {
      const a = await account();
      await enrichments.settled(a.id);
    },
  };
}

export type MailCache = ReturnType<typeof createMailCache>;
