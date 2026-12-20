import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, writeAtomically } from "@plugins/database/server";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import { defineJob, type EnqueueTx } from "@plugins/infra/plugins/jobs/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  mailCache,
  mailCacheReads,
  MailThreadUnavailableError,
  onMailThreadsChanged,
} from "@plugins/apps/plugins/mail/plugins/cache/server";
import type {
  MailOpUndo,
  MailThreadOp,
} from "@plugins/apps/plugins/mail/plugins/cache/core";
import type { ThreadSummary } from "@plugins/apps/plugins/mail/plugins/provider/core";
import {
  isSortable,
  mailSortCorrectionIdKind,
  mailThreadSort,
  senderKeyOf,
  type MailBundleId,
  type MailFact,
  type MailFactLink,
  type MailSortBy,
  type MailSortState,
  type MailSortUndo,
  type MailThreadSort,
} from "../../core";
import { sortingEnabled } from "./deriver";
import { notifySortsQueued } from "./hold";
import { _mailMessageSorts, _mailSortCorrections } from "./tables";

// The reader's half of a thread's sort (design §1 "Corrections", §4 the
// cards): `mail-sorting.thread` — the message a thread is sorted by and its
// newest fact's card — and the user's move with its undo.

/** A stored sort, as the reader's view reads it. */
export type StoredSortView = {
  state: MailSortState;
  bundle: string | null;
  needs: boolean | null;
  by: MailSortBy | null;
  fact: MailFact | null;
  links: readonly MailFactLink[] | null;
};

/**
 * The received messages a thread is sorted by, newest first: sortable
 * (`isSortable`), held new mail left out (as its row leaves it out).
 */
function sortedByNewest(
  s: ThreadSummary,
  sorts: ReadonlyMap<string, { state: MailSortState }>,
): ThreadSummary["messages"] {
  return s.messages
    .filter(isSortable)
    .filter((m) => sorts.get(m.id as string)?.state !== "held")
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

/**
 * The thread's sort as the reader shows it (pure): its newest received
 * message's sort (a message with no sort row yet reads `sorting`) and the card of the newest sorted message with a fact
 * — the same message the row's fact comes from (`threadDerived`).
 */
export function threadSortView(
  s: ThreadSummary,
  sorts: ReadonlyMap<string, StoredSortView>,
): MailThreadSort {
  const newestFirst = sortedByNewest(s, sorts);
  const head = newestFirst[0];
  let sort: MailThreadSort["sort"] = null;
  if (head !== undefined) {
    const row = sorts.get(head.id as string);
    sort = {
      messageId: head.id as string,
      state: row?.state ?? "sorting",
      bundle: row?.bundle ?? null,
      needs: row?.needs ?? null,
      by: row?.by ?? null,
    };
  }
  let card: MailThreadSort["card"] = null;
  for (const m of newestFirst) {
    const row = sorts.get(m.id as string);
    if (row?.state !== "sorted" || row.fact === null) continue;
    card = {
      messageId: m.id as string,
      fact: row.fact,
      links: [...(row.links ?? [])],
    };
    break;
  }
  return { sort, card };
}

/** The thread's summary and account, or the reader's refusal. */
export async function summaryOf(
  threadId: string,
): Promise<{ accountId: string; summary: ThreadSummary }> {
  let read;
  try {
    read = await mailCache.threadSummary(threadId);
  } catch (err) {
    if (err instanceof MailThreadUnavailableError)
      throw mailThreadSort.refuse(err.reason, err.message);
    throw err;
  }
  if (read === null)
    throw mailThreadSort.refuse("gone", `no thread ${threadId}`);
  return read;
}

async function loadThreadSort(threadId: string): Promise<MailThreadSort> {
  const { accountId, summary } = await summaryOf(threadId);
  if (!sortingEnabled()) return { sort: null, card: null };
  const s = _mailMessageSorts;
  const rows = await db
    .select({
      messageId: s.messageId,
      state: s.state,
      bundle: s.bundle,
      needs: s.needs,
      by: s.by,
      fact: s.fact,
      links: s.links,
    })
    .from(s)
    .where(
      and(
        eq(s.accountId, accountId),
        inArray(
          s.messageId,
          summary.messages.map((m) => m.id as string),
        ),
      ),
    );
  const sorts = new Map(rows.map((r) => [r.messageId, r]));
  return threadSortView(summary, sorts);
}

export const mailThreadSortServed = serveValue(mailThreadSort, {
  source: "external",
  changes: "notified",
  // The cache's summary (and its providers', when not cached) and this
  // plugin's sorts — the cache's reads include its row derivers' (the
  // sorting deriver's `reads`) — which move only through stage 1, stage 2
  // and a move, each notifying its threads (`mailCache.derivedChanged`),
  // which the cache announces (`onMailThreadsChanged`).
  reads: mailCacheReads,
  loader: ({ id }) => loadThreadSort(id),
  throttleMs: 500,
});

onMailThreadsChanged((ids) => {
  if (ids === undefined) mailThreadSortServed.notifyEverySubscribed();
  else for (const id of ids) mailThreadSortServed.notify({ id });
});

/** What a move reads and calls besides the database (tests pass their own). */
export type MoveDeps = {
  enabled: () => boolean;
  summary: (
    threadId: string,
  ) => Promise<{ accountId: string; summary: ThreadSummary }>;
  apply: (ids: readonly string[], op: MailThreadOp) => Promise<MailOpUndo[]>;
  /** These threads' rows moved. */
  changed: (threadIds: readonly string[]) => void;
  /** Some messages wait for the model again. */
  queued: () => void;
};

const MOVE_DEPS: MoveDeps = {
  enabled: sortingEnabled,
  summary: summaryOf,
  apply: async (ids, op) => (await mailCache.apply(ids, op)).undo,
  changed: (ids) => mailCache.derivedChanged(ids),
  queued: () => notifySortsQueued("old"),
};

export type MoveRequest = {
  threadId: string;
  bundle: MailBundleId;
  needs: boolean;
  removeLabels: readonly string[];
};

type SortBefore = {
  messageId: string;
  state: MailSortState;
  bundle: string | null;
  needs: boolean | null;
  by: MailSortBy | null;
  rule: string | null;
  sortedAt: Date | null;
};

function beforeOf(r: SortBefore): MailSortUndo["sort"] {
  return {
    messageId: r.messageId,
    state: r.state,
    bundle: r.bundle,
    needs: r.needs,
    by: r.by,
    rule: r.rule,
    sortedAt: r.sortedAt === null ? null : r.sortedAt.toISOString(),
  };
}

/**
 * "Move to another bundle" (design §1, "Corrections"): the thread's newest
 * received message sorted by the user (`by: user`, `rule: user`: never
 * overwritten, kept by a re-sort) and a correction recorded. That message
 * only: the sender's other and future mail stay the model's — the
 * correction is a record to tune the prompt from. Labels named are taken
 * off first (a bundled label wins over any sort). Answers
 * what undoes it all.
 */
export async function moveSort(
  req: MoveRequest,
  deps: MoveDeps = MOVE_DEPS,
): Promise<MailSortUndo> {
  if (!deps.enabled())
    throw new HttpError(
      409,
      "Mail sorting is off (Settings → Config → mail-sorting)",
    );
  const { accountId, summary } = await deps.summary(req.threadId);
  const s = _mailMessageSorts;
  const existing = await db
    .select()
    .from(s)
    .where(
      and(
        eq(s.accountId, accountId),
        inArray(
          s.messageId,
          summary.messages.map((m) => m.id as string),
        ),
      ),
    );
  const head = sortedByNewest(
    summary,
    new Map(existing.map((r) => [r.messageId, r])),
  )[0];
  if (head === undefined)
    throw new HttpError(400, "This conversation has no received mail to sort");
  const messageId = head.id as string;
  const own = existing.find((r) => r.messageId === messageId) ?? null;
  const senderKey = own?.senderKey ?? senderKeyOf(head);
  const labels: MailOpUndo[] =
    req.removeLabels.length === 0
      ? []
      : await deps.apply([req.threadId], {
          kind: "labels",
          add: [],
          remove: [...req.removeLabels],
        });
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const before: MailSortUndo["sort"] =
      own !== null
        ? beforeOf(own)
        : {
            messageId,
            // No row before: the undo puts back "not sorted yet".
            state: "sorting",
            bundle: null,
            needs: null,
            by: null,
            rule: null,
            sortedAt: null,
          };
    const set = {
      state: "sorted" as const,
      bundle: req.bundle,
      needs: req.needs,
      by: "user" as const,
      rule: "user",
      sortedAt: now,
      error: null,
      failure: null,
      failedAsk: null,
    };
    await tx
      .insert(s)
      .values({
        accountId,
        messageId,
        threadId: req.threadId,
        senderKey,
        ...set,
      })
      .onConflictDoUpdate({ target: [s.accountId, s.messageId], set });
    const [correction] = await tx
      .insert(_mailSortCorrections)
      .values({
        id: mailSortCorrectionIdKind.mint(),
        accountId,
        messageId,
        senderKey,
        fromBundle: own?.bundle ?? null,
        fromNeeds: own?.needs ?? null,
        toBundle: req.bundle,
        toNeeds: req.needs,
      })
      .returning({ id: _mailSortCorrections.id });
    return {
      accountId,
      threadId: req.threadId,
      sort: before,
      correctionId: correction!.id,
      labels,
    } satisfies MailSortUndo;
  });
  deps.changed([result.threadId]);
  return result;
}

/** Undoes a move: its sort, its correction and its labels as they were. */
export async function undoMove(
  u: MailSortUndo,
  deps: MoveDeps = MOVE_DEPS,
): Promise<void> {
  const s = _mailMessageSorts;
  const b = u.sort;
  // Each write names its own row (the sort, the correction), neither reads
  // the other's effect: one statement.
  await writeAtomically(db, [
    db
      .update(s)
      .set({
        state: b.state,
        bundle: b.bundle,
        needs: b.needs,
        by: b.by,
        rule: b.rule,
        sortedAt: b.sortedAt === null ? null : new Date(b.sortedAt),
      })
      .where(and(eq(s.accountId, u.accountId), eq(s.messageId, b.messageId))),
    db
      .delete(_mailSortCorrections)
      .where(
        and(
          eq(_mailSortCorrections.accountId, u.accountId),
          eq(_mailSortCorrections.id, u.correctionId),
        ),
      ),
  ]);
  for (const l of u.labels) await deps.apply(l.ids, l.op);
  deps.changed([u.threadId]);
  // A message put back to "not sorted yet" waits for the model again.
  if (b.state !== "sorted") deps.queued();
}

/**
 * A code's expiry (design §1.5, `needsUntil`): its thread's `needsYou` turns
 * false past it (read at read time), so at that instant the thread's rows
 * are re-read and it drops out of the Inbox into its bundle — a re-filing,
 * never Done. A durable delayed job, not a timer in memory.
 */
export const mailSortingNeedsUntilJob = defineJob({
  name: "mail-sorting.needs-until",
  description:
    "Re-files a conversation whose code just expired: it leaves the Inbox for its bundle (never marked Done).",
  hold: "instant",
  input: z.object({ threadIds: z.array(z.string()).max(100) }),
  event: z.never(),
  dedup: "none",
  run: async ({ input }) => {
    mailCache.derivedChanged(input.threadIds);
  },
});

/** Schedules the re-filing of these threads at `at`, in the caller's transaction. */
export async function scheduleNeedsUntil(
  at: Date,
  threadIds: readonly string[],
  tx: EnqueueTx,
): Promise<void> {
  await mailSortingNeedsUntilJob.enqueue(
    { threadIds: [...threadIds] },
    { runAt: at, tx },
  );
}
