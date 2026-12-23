import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lt,
  lte,
  max,
  min,
  notInArray,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { db } from "@plugins/database/server";
import {
  _conversations,
  getConversation,
} from "@plugins/tasks/plugins/tasks-core/server";
import { turnIdKind, type TurnId } from "../../core";
import {
  CITABLE_TURN_KINDS,
  isFromPerson,
  resumesStopped,
  SETTLED_TURN_STATES,
  staysOnStop,
  takenBackLaunches,
  TurnKindSchema,
  typedTextOf,
} from "../../core";
import type { CitableTurn, TurnKind, TurnState } from "../../core";
import { _conversationTurns } from "./tables";
import { userTurnSent } from "./tables-user-turn-sent-event";
import {
  CONFIRMABLE_STATES,
  promptIs,
  transitionTurn,
  type TurnEvent,
} from "./transition";
import { notifyStatusEvidence } from "./status-evidence-signal";

/** One ledger row, as the server holds it. */
export type TurnRow = typeof _conversationTurns.$inferSelect;

/** A turn about to enter the ledger. */
export interface NewTurn {
  id: TurnId;
  kind: TurnKind;
  text: string;
  /** What reaches the CLI — for an `event`, its raw body (the accept wraps it). */
  typedText: string;
  /**
   * Run on the transaction that inserts the row, and only when it does: a
   * sender records "this went out as that turn" atomically with the ledger's
   * own record of it, instead of asking the ledger later — settled rows are
   * swept after a week, so "no row" never means "never sent". A throw rolls
   * the insert back (the turn is not recorded, nothing is typed).
   */
  onRecorded?: (tx: Tx) => Promise<void>;
}

/** The transaction a ledger write runs on. */
export type LedgerTx = Parameters<
  Parameters<NodePgDatabase["transaction"]>[0]
>[0];
type Tx = LedgerTx;

/** What the accept decided for one turn. */
export type AcceptOutcome =
  | { kind: "not-found" }
  /** Kept as `held`: the conversation's agent is still coming up ({@link isComingUp}). */
  | { kind: "held"; turn: TurnRow }
  /**
   * Recorded as `typing`: the caller delivers it now — resuming the
   * conversation first when it is stopped and the turn's kind resumes it
   * (`resumesStopped`).
   */
  | { kind: "send"; turn: TurnRow }
  /**
   * Not recorded: the conversation is stopped (no agent) and a turn of this
   * kind does not resume it (`resumesStopped`).
   */
  | { kind: "stopped"; status: "gone" | "done" }
  /** A row with this id exists already — a retried request; nothing to do. */
  | { kind: "duplicate"; turn: TurnRow };

/**
 * Whether a conversation's agent cannot take input yet: it is `starting` (a
 * launch, a Resume), or a hibernation resume is bringing its process back up
 * while the row keeps showing `waiting` (`resumingSince`).
 */
function isComingUp(conversation: {
  status: string;
  resumingSince: Date | null;
}): boolean {
  return (
    conversation.status === "starting" || conversation.resumingSince !== null
  );
}

const COMING_UP_COLUMNS = {
  status: _conversations.status,
  resumingSince: _conversations.resumingSince,
};

/**
 * Record a turn, held when the conversation's agent is still coming up
 * ({@link isComingUp}) and otherwise `typing` for the caller to deliver.
 *
 * The conversation ROW lock is what the held-turn paths' correctness rests on:
 * every flip out of coming-up (`starting` → live, `resumingSince` cleared) is
 * an UPDATE of that row, so it
 * serializes behind the accept — a turn is either held before the flip (and the
 * flush the reconciler enqueues AFTER its write sees it), or the accept sees the
 * new status and sends directly. No turn can be held after the last flush
 * looked. The send itself happens after this commits: it can write the row (a
 * hibernated conversation resumes first), and holding the lock across that
 * would wait on itself.
 *
 * The id is the client's: a second request with it finds the row the first one
 * wrote and changes nothing, which is what makes the endpoints idempotent.
 */
export async function acceptTurn(
  conversationId: string,
  turn: NewTurn,
  conn: NodePgDatabase = db,
): Promise<AcceptOutcome> {
  return conn.transaction(async (tx) => {
    const [conversation] = await tx
      .select(COMING_UP_COLUMNS)
      .from(_conversations)
      .where(eq(_conversations.id, conversationId))
      .for("update");
    if (!conversation) return { kind: "not-found" };
    if (
      (conversation.status === "gone" || conversation.status === "done") &&
      !resumesStopped(turn.kind)
    ) {
      // A retried request still finds the row its first attempt wrote.
      const existing = await existingTurn(tx, conversationId, turn.id);
      return existing
        ? { kind: "duplicate", turn: existing }
        : { kind: "stopped", status: conversation.status };
    }
    const held = isComingUp(conversation);
    const [inserted] = await tx
      .insert(_conversationTurns)
      .values({
        id: turn.id,
        conversationId,
        kind: turn.kind,
        text: turn.text,
        // An `event` is typed inside its envelope — applied here, the one
        // door every turn enters by, so no sender can deliver one bare.
        typedText: typedTextOf(turn.kind, turn.typedText),
        state: held ? "held" : "typing",
      })
      .onConflictDoNothing({ target: _conversationTurns.id })
      .returning();
    if (inserted) {
      await turn.onRecorded?.(tx);
      return { kind: held ? "held" : "send", turn: inserted };
    }
    const existing = await existingTurn(tx, conversationId, turn.id);
    if (!existing) throw new Error(`turn ${turn.id} conflicted but is gone`);
    return { kind: "duplicate", turn: existing };
  });
}

/**
 * Record texts put in this conversation's composer that no record here says a
 * person typed: a fork's, whose source holds the rows, or a rewind's to a
 * message another conversation sent or no row stands for. Each is a `launch`
 * already `returned` — a prompt taken back, which is what a fork at the
 * launch prompt opens on — so a message repeating its words counts as the
 * user's only with a person-typed record (`takenBackLaunchesSaying`). One the
 * conversation already holds as taken back is not written twice.
 */
export async function recordUntypedDrafts(
  conversationId: string,
  texts: readonly string[],
  conn: NodePgDatabase = db,
): Promise<void> {
  const wanted = new Set(texts.filter((text) => text.trim() !== ""));
  if (wanted.size === 0) return;
  for (const { text } of takenBackLaunches(
    await citableTurns(conversationId, conn),
  ))
    wanted.delete(text);
  if (wanted.size === 0) return;
  await conn.insert(_conversationTurns).values(
    [...wanted].map((text) => ({
      id: turnIdKind.mint(),
      conversationId,
      kind: "launch" as const,
      text,
      typedText: text,
      state: "returned" as const,
    })),
  );
}

/** The row a repeated id already wrote — throws when it is another conversation's. */
async function existingTurn(
  tx: Tx,
  conversationId: string,
  turnId: TurnId,
): Promise<TurnRow | null> {
  const [existing] = await tx
    .select()
    .from(_conversationTurns)
    .where(eq(_conversationTurns.id, turnId));
  if (!existing) return null;
  if (existing.conversationId !== conversationId) {
    throw new Error(
      `turn ${turnId} already belongs to conversation ${existing.conversationId}, not ${conversationId}`,
    );
  }
  return existing;
}

/**
 * Hold a `typing` turn when its conversation's agent is coming up — a resume
 * started between the accept and the send. Same row lock as {@link acceptTurn},
 * for the same reason: held before the flip out of coming-up, or not at all.
 * Returns whether it was held.
 */
export async function holdIfStarting(
  turnId: string,
  conn: NodePgDatabase = db,
): Promise<boolean> {
  return conn.transaction(async (tx) => {
    const [turn] = await tx
      .select({ conversationId: _conversationTurns.conversationId })
      .from(_conversationTurns)
      .where(eq(_conversationTurns.id, turnIdKind.key(turnId)));
    if (!turn) throw new Error(`turn ${turnId} not found`);
    const [conversation] = await tx
      .select(COMING_UP_COLUMNS)
      .from(_conversations)
      .where(eq(_conversations.id, turn.conversationId))
      .for("update");
    if (!conversation || !isComingUp(conversation)) return false;
    const applied = await applyInTx(tx, turnId, { kind: "hold" });
    return applied.changed;
  });
}

export async function getTurn(
  turnId: string,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<TurnRow | null> {
  const [row] = await conn
    .select()
    .from(_conversationTurns)
    .where(eq(_conversationTurns.id, turnIdKind.key(turnId)));
  return row ?? null;
}

interface Applied {
  row: TurnRow;
  /** The state before the event. */
  was: TurnState;
  changed: boolean;
}

async function applyInTx(
  tx: Tx,
  turnId: string,
  event: TurnEvent,
): Promise<Applied> {
  const [row] = await tx
    .select()
    .from(_conversationTurns)
    .where(eq(_conversationTurns.id, turnIdKind.key(turnId)))
    .for("update");
  if (!row) throw new Error(`turn ${turnId} not found`);
  const next = transitionTurn(row, event);
  if (!next) return { row, was: row.state, changed: false };
  const [updated] = await tx
    .update(_conversationTurns)
    .set({ state: next.state, ...next.patch })
    .where(eq(_conversationTurns.id, turnIdKind.key(turnId)))
    .returning();
  return { row: updated!, was: row.state, changed: true };
}

/**
 * What a change means beyond the row: the status reconciler's evidence moved
 * when the row entered or left a pending state; `conversation.userTurnSent`
 * when it is the moment the agent got a user's message — it confirmed a
 * `turn` row.
 */
async function afterChange(applied: Applied): Promise<void> {
  if (!applied.changed) return;
  const { row } = applied;
  if (isPending(applied.was) !== isPending(row.state))
    notifyStatusEvidence(row.conversationId);
  if (row.kind !== "turn" || row.state !== "accepted") return;
  const conversation = await getConversation(row.conversationId);
  if (conversation) {
    await userTurnSent.emit({
      conversationId: row.conversationId,
      taskId: conversation.taskId,
      text: row.text,
    });
  }
}

/**
 * Apply `event` to the turn — the ONLY way a ledger state changes. Locks the
 * row, asks {@link transitionTurn}, writes its answer, then announces it
 * (`userTurnSent`). Returns the row as it now stands; an event that does not
 * apply leaves it untouched.
 */
export async function applyTurnEvent(
  turnId: string,
  event: TurnEvent,
  conn: NodePgDatabase = db,
): Promise<TurnRow> {
  const applied = await conn.transaction((tx) => applyInTx(tx, turnId, event));
  await afterChange(applied);
  return applied.row;
}

/** The conversation's held turns, oldest first — the order they were accepted. */
export async function listHeldTurns(
  conversationId: string,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<TurnRow[]> {
  return conn
    .select()
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        eq(_conversationTurns.state, "held"),
      ),
    )
    .orderBy(asc(_conversationTurns.createdAt), asc(_conversationTurns.id));
}

export async function hasHeldTurns(
  conversationId: string,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<boolean> {
  const [row] = await conn
    .select({ id: _conversationTurns.id })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        eq(_conversationTurns.state, "held"),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** What the agent's confirmation of one turn found. */
export type ConfirmOutcome =
  /** The row is `accepted` now. */
  | { kind: "confirmed"; turn: TurnRow }
  /** The row was settled already (a replayed line, or Stop got there first): unchanged. */
  | { kind: "settled"; turn: TurnRow }
  /** No row has the id. */
  | { kind: "unknown-turn" }
  /** The row is another conversation's. Unchanged. */
  | { kind: "other-conversation"; owner: string };

/**
 * The agent took turn `turnId` (its `turn_started` echoed the id the turn was
 * sent with), as the transcript line `promptUuid`, at `at`: THAT row becomes
 * `accepted` — the `confirmed` event, whatever the row's state short of
 * settled. A row already settled is left as it is, so replaying the line
 * changes nothing. A confirmed row signals `onStatusEvidence` and announces
 * `userTurnSent`.
 *
 * An id no row has, or another conversation's, is a fact the caller reports:
 * the ledger does not guess which row it meant.
 */
export async function confirmTurn(
  conversationId: string,
  turnId: string,
  promptUuid: string,
  at: Date,
  conn: NodePgDatabase = db,
): Promise<ConfirmOutcome> {
  const found = await conn.transaction(
    async (
      tx,
    ): Promise<
      | Extract<ConfirmOutcome, { kind: "unknown-turn" | "other-conversation" }>
      | { kind: "applied"; applied: Applied }
    > => {
      const [owner] = await tx
        .select({ conversationId: _conversationTurns.conversationId })
        .from(_conversationTurns)
        .where(eq(_conversationTurns.id, turnIdKind.key(turnId)))
        .for("update");
      if (!owner) return { kind: "unknown-turn" };
      if (owner.conversationId !== conversationId) {
        return { kind: "other-conversation", owner: owner.conversationId };
      }
      const applied = await applyInTx(tx, turnId, {
        kind: "confirmed",
        promptUuid,
        at,
      });
      return { kind: "applied", applied };
    },
  );
  if (found.kind !== "applied") return found;
  const { applied } = found;
  await afterChange(applied);
  if (!applied.changed) return { kind: "settled", turn: applied.row };
  notifyStatusEvidence(conversationId);
  return { kind: "confirmed", turn: applied.row };
}

/**
 * TEMPORARY. Resolve the turn the agent reported taking at `at` WITHOUT an id
 * — an agent started before turn ids, whose launch prompt carries none: the
 * oldest unsettled row whose typed text IS the prompt (`promptIs`, equality
 * only). A prompt matching no row is not resolved. Returns the resolved row,
 * or null. A resolved row signals `onStatusEvidence`.
 *
 * Deleted, with `confirmed-by-text`, once no agent started before turn ids
 * runs — no live `conversations_ext_sdk_agent` row with `turn_ids` false
 * ({@link confirmTurn} is the path).
 */
export async function resolvePromptSubmit(
  conversationId: string,
  prompt: string,
  promptUuid: string,
  at: Date,
  conn: NodePgDatabase = db,
): Promise<TurnRow | null> {
  const oldestFirst = await conn
    .select()
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        inArray(_conversationTurns.state, CONFIRMABLE_STATES),
      ),
    )
    .orderBy(asc(_conversationTurns.createdAt), asc(_conversationTurns.id));
  for (const candidate of oldestFirst.filter((row) =>
    promptIs(prompt, row.typedText),
  )) {
    const applied = await conn.transaction((tx) =>
      applyInTx(tx, candidate.id, {
        kind: "confirmed-by-text",
        prompt,
        promptUuid,
        at,
      }),
    );
    await afterChange(applied);
    if (applied.changed) {
      notifyStatusEvidence(conversationId);
      return applied.row;
    }
  }
  return null;
}

/**
 * The kinds of turn a person sends: what they wrote, an answer typed into a
 * dismissed question's menu, the wrap-up they clicked (core's `TURN_SENDER`).
 */
const PERSON_TURN_KINDS = TurnKindSchema.options.filter(isFromPerson);

/** The states of a turn that never reached the agent, or that Stop took back. */
const UNSPOKEN_TURN_STATES = [
  "failed",
  "withdrawn",
  "returned",
] as const satisfies readonly TurnState[];

/**
 * When a person last sent this conversation a turn (its row's creation:
 * their word, even while it still waits to be typed), or null when they never
 * did — up to `asOf` when given (a reader judging a turn that ended then).
 * Turns that never reached the agent, or Stop took back, do not count.
 */
export async function latestPersonTurnAt(
  conversationId: string,
  asOf?: Date,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<Date | null> {
  const [row] = await conn
    .select({ at: max(_conversationTurns.createdAt) })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        inArray(_conversationTurns.kind, PERSON_TURN_KINDS),
        notInArray(_conversationTurns.state, [...UNSPOKEN_TURN_STATES]),
        asOf === undefined
          ? undefined
          : lte(_conversationTurns.createdAt, asOf),
      ),
    );
  return row?.at ?? null;
}

/**
 * The turns of this conversation a claim that "the user asked" may point to
 * ({@link CITABLE_TURN_KINDS}, settled), newest first. Which
 * of them holds a quote is core's to say (`findUserTurnSaying`,
 * `findLaunchTurnSaying`). The retention sweep keeps the ones that count, so a
 * long conversation's first ask is still found.
 */
export async function citableTurns(
  conversationId: string,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<CitableTurn[]> {
  return await conn
    .select({
      id: _conversationTurns.id,
      kind: _conversationTurns.kind,
      state: _conversationTurns.state,
      text: _conversationTurns.text,
    })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        inArray(_conversationTurns.kind, [...CITABLE_TURN_KINDS]),
        inArray(_conversationTurns.state, [...SETTLED_TURN_STATES]),
      ),
    )
    .orderBy(desc(_conversationTurns.createdAt));
}

/**
 * When the CLI last confirmed submitting a turn, per conversation (absent: it
 * never did). The status reconciler's evidence that an agent is working even
 * while its session file still reads idle — see `liveStatusFor`.
 */
export async function latestSubmitAt(
  conversationIds: readonly string[],
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<Map<string, Date>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await conn
    .select({
      conversationId: _conversationTurns.conversationId,
      at: max(_conversationTurns.submittedAt),
    })
    .from(_conversationTurns)
    .where(inArray(_conversationTurns.conversationId, [...conversationIds]))
    .groupBy(_conversationTurns.conversationId);
  return new Map(
    rows.flatMap((row) => (row.at ? [[row.conversationId, row.at]] : [])),
  );
}

/**
 * The states of a turn the agent will start with nobody doing anything more:
 * `typing` (being sent — the launch prompt while its agent comes up) and
 * `typed` (in its CLI's queue, started at the next tool boundary or the turn's
 * end). Each leaves only by an event — the agent's confirmation, a failure,
 * the agent going away or a new one starting (`dropped`), Stop, a restart of
 * the sender (`failOrphanedTypingTurns`) — never a timer. Not `held`: that
 * turn waits for a flush which may never come (`held-turn-undelivered`), so it
 * is no evidence the agent will run.
 */
const PENDING_TURN_STATES = [
  "typing",
  "typed",
] as const satisfies readonly TurnState[];

function isPending(state: TurnState): boolean {
  return (PENDING_TURN_STATES as readonly TurnState[]).includes(state);
}

/**
 * The conversations of `conversationIds` holding a turn their agent has not
 * started yet but will on its own ({@link PENDING_TURN_STATES}), each with
 * when its oldest such turn entered that state (`updated_at`: every state
 * change touches it) — the turn the agent must start first. The status
 * reconciler's evidence that an agent between turns is not at rest: its
 * launch prompt while its CLI boots, a turn queued behind a turn that just
 * ended — see `liveStatusFor`, which also reads the time: a turn an idle
 * agent leaves unstarted for too long means the agent is stuck, not working.
 * A row leaving these states signals `onStatusEvidence`, so the status
 * follows it.
 */
export async function pendingTurnsSince(
  conversationIds: readonly string[],
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<Map<string, Date>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await conn
    .select({
      conversationId: _conversationTurns.conversationId,
      since: min(_conversationTurns.updatedAt),
    })
    .from(_conversationTurns)
    .where(
      and(
        inArray(_conversationTurns.conversationId, [...conversationIds]),
        inArray(_conversationTurns.state, [...PENDING_TURN_STATES]),
      ),
    )
    .groupBy(_conversationTurns.conversationId);
  return new Map(
    rows.flatMap((row) =>
      row.since ? [[row.conversationId, row.since] as const] : [],
    ),
  );
}

/**
 * Fail every turn still `typing` since before `bootedAt`: the process sending
 * it died mid-send (a backend restart), so nothing will ever record its
 * verdict, and it would read as a turn the agent is about to start forever.
 * Failed is the honest verdict — Retry; a confirmation still wins if the agent
 * did take it. Returns how many it failed.
 */
export async function failOrphanedTypingTurns(
  bootedAt: Date,
  conn: NodePgDatabase = db,
): Promise<number> {
  const orphans = await conn
    .select({ id: _conversationTurns.id })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.state, "typing"),
        lt(_conversationTurns.updatedAt, bootedAt),
      ),
    );
  let failed = 0;
  for (const { id } of orphans) {
    const row = await applyTurnEvent(
      id,
      {
        kind: "failed",
        error:
          "The backend restarted while sending it, so it may never have reached the agent.",
      },
      conn,
    );
    if (row.state === "failed") failed++;
  }
  return failed;
}

/**
 * Mark `returned` every delivered turn sent at or after `since` — the turns a
 * rewind cut out of the transcript. Returns them.
 */
export async function returnTurnsSince(
  conversationId: string,
  since: Date,
  conn: NodePgDatabase = db,
): Promise<TurnRow[]> {
  const cut = await conn
    .select({ id: _conversationTurns.id })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        inArray(_conversationTurns.state, ["typed", "accepted"]),
        gte(_conversationTurns.createdAt, since),
      ),
    )
    .orderBy(asc(_conversationTurns.createdAt), asc(_conversationTurns.id));
  const returned: TurnRow[] = [];
  for (const { id } of cut) {
    returned.push(await applyTurnEvent(id, { kind: "returned" }, conn));
  }
  return returned;
}

/**
 * Fail every turn still `typed` that was sent before `exitedAt` — the agent
 * went away with it in its CLI's queue, so it never ran. A turn sent after the
 * exit went to the agent that replaced it and is left alone.
 */
export async function dropTypedTurns(
  conversationId: string,
  exitedAt: Date,
  conn: NodePgDatabase = db,
): Promise<TurnRow[]> {
  const waiting = await conn
    .select({ id: _conversationTurns.id })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        eq(_conversationTurns.state, "typed"),
        lte(_conversationTurns.createdAt, exitedAt),
      ),
    )
    .orderBy(asc(_conversationTurns.createdAt), asc(_conversationTurns.id));
  const dropped: TurnRow[] = [];
  for (const { id } of waiting) {
    const row = await applyTurnEvent(id, { kind: "dropped" }, conn);
    if (row.state === "failed") dropped.push(row);
  }
  return dropped;
}

/**
 * Mark `returned` every held turn Stop takes back — while the conversation is
 * starting, none of them reached the agent. One that is not the user's to take
 * back ({@link staysOnStop}: an app message) stays held, for the flush to
 * deliver once the agent is up. Each write is conditional on `held`,
 * like the `deliver` claim of the launch and the flush, so a turn being
 * claimed at this moment is either taken back whole or delivered whole.
 * `mayTake` narrows it further. Returns the turns taken back,
 * oldest first.
 */
export async function returnHeldTurns(
  conversationId: string,
  {
    mayTake = () => true,
    conn = db,
  }: { mayTake?: (turn: TurnRow) => boolean; conn?: NodePgDatabase } = {},
): Promise<TurnRow[]> {
  const returned: TurnRow[] = [];
  for (const held of await listHeldTurns(conversationId, conn)) {
    if (staysOnStop(held.kind) || !mayTake(held)) continue;
    const row = await applyTurnEvent(held.id, { kind: "returned" }, conn);
    if (row.state === "returned") returned.push(row);
  }
  return returned;
}

/**
 * Whether a turn is on its way into the agent: claimed for delivery
 * (`typing`), or typed and not confirmed yet (`typed`). While the conversation
 * is starting, such a turn is the launch message riding the agent's start.
 */
export async function hasTurnInFlight(
  conversationId: string,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<boolean> {
  const [row] = await conn
    .select({ id: _conversationTurns.id })
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        inArray(_conversationTurns.state, ["typing", "typed"]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * The conversation's `typed` turns: handed to its agent, not taken yet (no
 * `turn_started`), in the order they were handed over, which is the order it
 * takes them (a retried turn keeps its first `createdAt`). One leaves `typed`
 * only by an event, each of which signals `onStatusEvidence`, so a caller can
 * wait push-based.
 */
export async function listTypedTurns(
  conversationId: string,
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<TurnRow[]> {
  return conn
    .select()
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        eq(_conversationTurns.state, "typed"),
      ),
    )
    .orderBy(asc(_conversationTurns.updatedAt), asc(_conversationTurns.id));
}

/**
 * The turns sent as these uuids, oldest first, whichever conversation sent
 * them: a fork's transcript holds its source's lines under the same uuids.
 */
export async function turnsOfSends(
  promptUuids: readonly string[],
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<TurnRow[]> {
  if (promptUuids.length === 0) return [];
  return conn
    .select()
    .from(_conversationTurns)
    .where(inArray(_conversationTurns.promptUuid, [...promptUuids]))
    .orderBy(asc(_conversationTurns.createdAt), asc(_conversationTurns.id));
}

/** The turns the agent took as one of these transcript lines, oldest first. */
export async function turnsByPromptUuids(
  conversationId: string,
  promptUuids: readonly string[],
  conn: Pick<NodePgDatabase, "select"> = db,
): Promise<TurnRow[]> {
  if (promptUuids.length === 0) return [];
  return conn
    .select()
    .from(_conversationTurns)
    .where(
      and(
        eq(_conversationTurns.conversationId, conversationId),
        inArray(_conversationTurns.promptUuid, [...promptUuids]),
      ),
    )
    .orderBy(asc(_conversationTurns.createdAt), asc(_conversationTurns.id));
}

/**
 * Mark `returned` every turn the agent took as one of these transcript lines —
 * the sends Stop took back or a rewind cut out, named by identity, never by a
 * send time. Lines no row was confirmed as (a tool result, a send from before
 * the ledger recorded uuids) are skipped. Returns the rows, oldest first.
 */
export async function returnTurnsByPromptUuids(
  conversationId: string,
  promptUuids: readonly string[],
  conn: NodePgDatabase = db,
): Promise<TurnRow[]> {
  const returned: TurnRow[] = [];
  for (const { id } of await turnsByPromptUuids(
    conversationId,
    promptUuids,
    conn,
  )) {
    returned.push(await applyTurnEvent(id, { kind: "returned" }, conn));
  }
  return returned;
}
