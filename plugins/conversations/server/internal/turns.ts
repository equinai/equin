import {
  RETRYABLE_TURN_STATES,
  resumesStopped,
  staysOnStop,
  turnIdKind,
  type TurnId,
  type TurnOrigin,
} from "@plugins/conversations/plugins/turn-ledger/core";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";
import type { ClockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import {
  acceptTurn,
  applyTurnEvent,
  getTurn,
  hasTurnInFlight,
  listTypedTurns,
  holdIfStarting,
  listHeldTurns,
  onStatusEvidence,
  returnHeldTurns,
  returnTurnsByPromptUuids,
  turnsByPromptUuids,
  type LedgerTx,
  type TurnRow,
} from "@plugins/conversations/plugins/turn-ledger/server";
import {
  QUESTION_WAITING_FOR,
  STUCK_TURN_WAITING_FOR,
} from "../../core/turn-gate";
import {
  ensureResumed,
  ResumeBlockedError,
  resumeIfStopped,
} from "./lifecycle";
import { getConversation } from "@plugins/tasks/plugins/tasks-core/server";
import { withDeadline } from "@plugins/packages/plugins/deadline/core";
import { deliverHeldTurnsJob } from "./deliver-held-turns-job";
import { draftOf } from "./turn-draft";
import {
  conversationRuntime,
  withTerminal,
  type ConversationRuntime,
  type OutgoingTurn,
} from "./runtime";

// Every turn the app sends to an agent goes through here, and every one gets
// a row in the turn ledger (conversations/turn-ledger) first. The ledger says
// where the turn stands; the agent's own `turn_started` event says whether it
// went in. See research/2026-10-15-conversations-turn-ledger.md.
//
// A held turn — sent while its conversation was `starting`, or taken unread out
// of the CLI's queue by a Stop, which then delivers it itself — is otherwise
// delivered by exactly one of two paths:
//
//   A. The launch message: the oldest held turn is the launch prompt — typed
//      into the agent the spawn started early, once its workspace is ready
//      (spawn-job.ts → typeLaunchTurn), or carried by an inline launch's
//      start (lifecycle.ts → launchWithHeldTurn).
//   B. The flush once the agent can take input (deliver-held-turns-job.ts →
//      deliverHeldTurns), oldest first, through the ordinary verified send.
//
// Both claim a row with the `deliver` transition (held → typing, a conditional
// write only one claimant wins) and both run as the conversation's terminal
// writer (`withTerminal`), so the flush waits for the launch and never sees
// the launch's turn as still held. Path A carries one turn: one launch
// argument, one hook report.

/** What a sender hands in besides whose turn it is. */
export interface TurnContent {
  /** The client's id, which makes a retried request a no-op; minted when absent. */
  id?: TurnId;
  /** The turn as written, raw. */
  text: string;
  /**
   * What reaches the CLI (attachment refs resolved). For an `event`, the raw
   * body: the ledger types it inside the event envelope itself.
   */
  typedText: string;
  /**
   * Run on the transaction that records the turn in the ledger — only when
   * this call records it (not for a duplicate id, nor a refused `stopped`
   * turn). A throw rolls the record back and nothing is typed. See
   * `NewTurn.onRecorded`.
   */
  onRecorded?: (tx: LedgerTx) => Promise<void>;
}

/**
 * A turn as a sender hands it in: its content, and whom it is from. The sender
 * always says (`from`); there is no default.
 */
export type TurnSubmission = TurnContent & TurnOrigin;

export type SubmitOutcome =
  | { kind: "not-found" }
  /**
   * Nothing was recorded or typed: the conversation has no agent (`gone` /
   * `done`) and a turn of this kind does not bring it back (`resumesStopped`).
   */
  | { kind: "stopped"; status: "gone" | "done" }
  /** The ledger row as it stands after this call. */
  | { kind: "submitted"; turn: TurnRow };

/**
 * Record a turn and deliver it: held while the conversation is `starting`,
 * typed now otherwise. A stopped conversation (`gone` / `done`) is resumed by
 * a turn whose kind resumes it — the turn then waits, held, for the agent —
 * and refuses any other (`stopped`, nothing recorded). A request repeating an id the ledger already has
 * returns that row and types nothing. Throws when the delivery fails — the row
 * is `failed` by then, so the caller's error and the ledger agree.
 */
export async function submitTurn(
  conversationId: string,
  turn: TurnSubmission,
): Promise<SubmitOutcome> {
  const accepted = await acceptTurn(conversationId, {
    id: turn.id ?? turnIdKind.mint(),
    kind: turn.kind,
    text: turn.text,
    typedText: turn.typedText,
    onRecorded: turn.onRecorded,
  });
  switch (accepted.kind) {
    case "not-found":
    case "stopped":
      return accepted;
    case "held":
    case "duplicate":
      return { kind: "submitted", turn: accepted.turn };
    case "send":
      return {
        kind: "submitted",
        turn: await withTerminal(conversationId, () =>
          deliverLocked(accepted.turn, {
            resumeStopped: resumesStopped(accepted.turn.kind),
          }),
        ),
      };
  }
}

export type RetryOutcome =
  | { kind: "not-found" }
  | { kind: "not-retryable"; turn: TurnRow }
  | { kind: "retried"; turn: TurnRow };

/**
 * Deliver a `failed` turn again, as it was typed. Manual only: re-sending is
 * the user's call. Throws when the delivery fails again (the row is `failed`).
 */
export async function retryTurn(
  conversationId: string,
  turnId: string,
): Promise<RetryOutcome> {
  return withTerminal(conversationId, async () => {
    const turn = await getTurn(turnId);
    if (turn?.conversationId !== conversationId) return { kind: "not-found" };
    if (!(RETRYABLE_TURN_STATES as readonly string[]).includes(turn.state)) {
      return { kind: "not-retryable", turn };
    }
    const claimed = await applyTurnEvent(turn.id, {
      kind: "deliver",
      typedText: turn.typedText,
    });
    if (claimed.state !== "typing")
      return { kind: "not-retryable", turn: claimed };
    return {
      kind: "retried",
      turn: await deliverLocked(claimed, {
        resumeStopped: resumesStopped(claimed.kind),
      }),
    };
  });
}

export type WithdrawOutcome =
  | { kind: "not-found" }
  /** The row as it stands: `withdrawn`, or the state that refused it. */
  | { kind: "withdrawn" | "not-withdrawable"; turn: TurnRow };

/**
 * The user took a `failed` turn back instead of retrying it (the card's Copy
 * to draft, or Dismiss for a turn that is no draft of theirs): the row becomes
 * `withdrawn`. Touches no agent.
 */
export async function withdrawTurn(
  conversationId: string,
  turnId: string,
): Promise<WithdrawOutcome> {
  const turn = await getTurn(turnId);
  if (turn?.conversationId !== conversationId) return { kind: "not-found" };
  const after = await applyTurnEvent(turn.id, { kind: "withdraw" });
  return {
    kind: after.state === "withdrawn" ? "withdrawn" : "not-withdrawable",
    turn: after,
  };
}

/**
 * Path B: deliver every held turn, oldest first. Each turn gets its own
 * verdict — a failure leaves that row `failed` (Retry) and the flush goes on to
 * the next — and the first failure is rethrown once all were tried, so the job
 * run reads as failed too.
 */
export async function deliverHeldTurns(conversationId: string): Promise<void> {
  await withTerminal(conversationId, async () => {
    const [firstError] = await deliverHeldLocked(
      conversationId,
      await listHeldTurns(conversationId),
    );
    if (firstError !== undefined) throw firstError;
  });
}

/**
 * Deliver these held turns, in order, as the conversation's terminal writer.
 * Answers the failures, each already on its own row (`failed`: Retry). With no
 * agent running they all stay held: its next start flushes them. One that does
 * not answer is a failure too, with every turn still held.
 */
async function deliverHeldLocked(
  conversationId: string,
  turns: readonly TurnRow[],
): Promise<unknown[]> {
  if (turns.length === 0) return [];
  const { runtime } = await conversationRuntime(conversationId);
  const errors: unknown[] = [];
  try {
    if (!(await runtime.isRunning(conversationId))) return [];
  } catch (err) {
    return [err];
  }
  for (const held of turns) {
    const claimed = await applyTurnEvent(held.id, {
      kind: "deliver",
      typedText: held.typedText,
    });
    if (claimed.state !== "typing") continue;
    try {
      // Held turns wait for an agent coming up; one that stopped instead is
      // not brought back by its own flush.
      await deliverLocked(claimed, { resumeStopped: false });
    } catch (err) {
      errors.push(err);
    }
  }
  return errors;
}

/**
 * The agent's CLI gave this turn back unread at `at` (Stop empties its queue):
 * held again, for the Stop that asked to deliver or take back. The flush asked
 * for here is the backstop of a Stop that never gets there (it throws, the
 * backend restarts); it waits for the terminal, so it runs after the Stop and
 * normally finds nothing. A row typed since `at` was sent again already (a
 * replayed event), and is left alone; one a crash left held without its flush
 * gets it from the replay.
 */
export async function holdUnqueuedTurn(
  conversationId: string,
  turnId: string,
  at: Date,
): Promise<void> {
  if (!(await isStillWithCli(conversationId, turnId, at))) return;
  const held = await applyTurnEvent(turnId, { kind: "unqueued" });
  if (held.state === "held")
    await deliverHeldTurnsJob.enqueue({ conversationId });
}

/**
 * Stop asked for this turn back and the agent's CLI had not said by `at`
 * whether it had read it: `failed`, for the user to Retry, never sent again
 * by itself. The CLI starting it after all still makes it `accepted`.
 */
export async function failUnansweredTurn(
  conversationId: string,
  turnId: string,
  at: Date,
): Promise<void> {
  if (await isStillWithCli(conversationId, turnId, at))
    await applyTurnEvent(turnId, { kind: "unanswered" });
}

/**
 * Whether what the agent said of this turn at `at` still concerns it. Not when
 * it was typed again since, nor when its row went with a deleted conversation.
 */
async function isStillWithCli(
  conversationId: string,
  turnId: string,
  at: Date,
): Promise<boolean> {
  const turn = await getTurn(turnId);
  if (turn?.conversationId !== conversationId) return false;
  return !(turn.state === "typed" && turn.updatedAt > at);
}

/**
 * Path A. `launch` starts the session with the prompt it is handed: the oldest
 * held turn, if any, is the launch prompt. A launch that throws puts the turn
 * back to held: it never left.
 *
 * Call it only for a session that does not exist yet: a retry whose earlier
 * attempt already created the session must not, since `create` would no-op and
 * the claimed turn would never reach the agent.
 */
export async function launchWithHeldTurn(
  conversationId: string,
  launch: (prompt: OutgoingTurn | undefined) => Promise<void>,
): Promise<void> {
  await withOldestHeldTurn(conversationId, launch);
}

/**
 * Path A, for an agent the spawn started early — in its workspace's files,
 * before the workspace was ready (`WorkspacePrepareCtx.filesReady`). The
 * conversation is still `starting`, so every turn is held; once the workspace
 * is ready the spawn types the oldest one — the launch prompt — into the
 * running agent itself, as a launch would have carried it. The rest wait for
 * the flush the status flip out of `starting` triggers (path B).
 *
 * A retry that finds nothing held (an earlier attempt typed it, or Stop took
 * it back) types nothing.
 *
 * Answers when it typed one (stamped as it was handed to the agent: the
 * launch record's `prompt-typed`), or `undefined` when nothing was typed.
 */
export async function typeLaunchTurn(
  conversationId: string,
  runtime: Pick<ConversationRuntime, "send">,
): Promise<ClockStamp | undefined> {
  let typedAt: ClockStamp | undefined;
  await withOldestHeldTurn(conversationId, async (prompt) => {
    if (prompt === undefined) return;
    const at = clockStampNow();
    await runtime.send(conversationId, prompt);
    typedAt = at;
  });
  return typedAt;
}

/**
 * Claim the oldest held turn (held → typing) and hand it to `use` as the
 * conversation's terminal writer; `typed` once `use` returns, back to held
 * when it throws. `use(undefined)` when nothing is held.
 */
async function withOldestHeldTurn(
  conversationId: string,
  launch: (prompt: OutgoingTurn | undefined) => Promise<void>,
): Promise<void> {
  await withTerminal(conversationId, async () => {
    const [first] = await listHeldTurns(conversationId);
    if (!first) {
      await launch(undefined);
      return;
    }
    const claimed = await applyTurnEvent(first.id, {
      kind: "deliver",
      typedText: first.typedText,
    });
    if (claimed.state !== "typing") {
      await launch(undefined);
      return;
    }
    try {
      await launch({ turnId: claimed.id, text: claimed.typedText });
    } catch (err) {
      await applyTurnEvent(first.id, {
        kind: "release",
        typedText: first.typedText,
      });
      throw err;
    }
    await applyTurnEvent(first.id, { kind: "typed" });
  });
}

/**
 * Stop: the runtime interrupts the turn and, when it got no reply, takes it
 * back out of the session (`ConversationRuntime.stop`), its ledger row
 * `returned`. Returns the text for the web's draft — the row's own, the row
 * named by the transcript line the runtime took back.
 *
 * What is taken back is the turn's kind to say (turn-ledger's `TAKEN_BACK`): an
 * app message (another agent's, a watched task's report, the resume after an
 * API error) is not the user's draft, so it stays in the session, interrupted,
 * and the agent reads it with the next message; one still held is delivered
 * once the agent is up. A line the CLI merged such a message into stays whole.
 *
 * Turns queued in the CLI behind the stopped one come back out of its queue,
 * unread, and are held (`unqueued`): the app's always go in again, in order. The
 * user's follow the turn they were queued behind — back to the composer with
 * it, or, when it stays, on to the agent.
 *
 * While the conversation is starting there is no turn running yet, only turns
 * waiting for the agent (`held` — the launch prompt, and whatever was sent
 * since): Stop takes the user's back at once, without waiting for the workspace or
 * the agent. The spawn goes on and the agent comes up with nothing of the user's
 * to answer, so they edit the prompt and send it again; an app message held
 * beside it still goes in (the first one as the launch message). A launch message already riding the agent's
 * start (`typing` / `typed`) is stopped as a running turn, once the launch has
 * the terminal back.
 *
 * A relaunch that failed after the turn was taken back (or kept) does not
 * fail the Stop: it answers `relaunchFailure`, the runtime's sentence, for the
 * web to show beside whatever text came back.
 */
export async function stopTurn(
  conversationId: string,
): Promise<StopTurnResult> {
  const row = await getConversation(conversationId);
  if (!row) throw new Error(`Conversation ${conversationId} not found`);
  if (
    (row.status === "starting" || row.resumingSince !== null) &&
    !(await hasTurnInFlight(conversationId))
  ) {
    // Coming up with nothing on its way in: take the held turns back first,
    // racing the launch's claim (both conditional on `held`), then look again
    // — a launch that won the claim is stopped as a running turn below.
    const takenBack = await returnHeldTurns(conversationId);
    const stopped = (await hasTurnInFlight(conversationId))
      ? await stopRunningTurn(conversationId, row.waitingFor)
      : NOTHING_STOPPED;
    return {
      text: joinStopTexts(stopped.text, takenBack),
      relaunchFailure: stopped.relaunchFailure,
    };
  }
  return withTerminal(conversationId, async () => {
    const stopped = await stopRunningTurn(conversationId, row.waitingFor, {
      locked: true,
    });
    // As the terminal writer no launch or flush is claiming a held turn, so
    // taking them back here — after the wait, which may throw — is race-free
    // and loses none.
    return {
      text: joinStopTexts(
        stopped.text,
        await returnHeldTurns(conversationId, {
          mayTake: (turn) => !stopped.unqueued.includes(turn.id),
        }),
      ),
      relaunchFailure: stopped.relaunchFailure,
    };
  });
}

/** What Stop gives back. */
export interface StopTurnResult {
  /** The text taken back into the draft, or null. */
  text: string | null;
  /** Why the agent's relaunch failed (`StopResult.relaunchFailure`), or null. */
  relaunchFailure: string | null;
}

interface StoppedRunningTurn extends StopTurnResult {
  /** The turns taken out of the CLI's queue: not the caller's to take back. */
  unqueued: readonly string[];
}

const NOTHING_STOPPED: StoppedRunningTurn = {
  text: null,
  relaunchFailure: null,
  unqueued: [],
};

/** Oldest first: the running turn was sent before any turn held behind it. */
function joinStopTexts(
  stopped: string | null,
  takenBack: readonly TurnRow[],
): string | null {
  const texts = [stopped, draftOf(takenBack)].filter(
    (text): text is string => text !== null && text.trim().length > 0,
  );
  return texts.length > 0 ? texts.join("\n\n") : null;
}

/**
 * Stop the agent's running turn — first waiting for it to take a turn typed
 * into it ({@link awaitTypedTurnTaken}) — and return the draft text of the turn
 * it took back, or null when there is none (the turn stays, or is no draft).
 *
 * The turns queued behind it are held by the time the runtime's stop resolves
 * ({@link holdUnqueuedTurn}). They are delivered here, before the terminal is
 * let go, so no later message overtakes them. An agent left down by a failed
 * relaunch gets them at its next start.
 */
async function stopRunningTurn(
  conversationId: string,
  waitingFor: string | null,
  { locked }: { locked: boolean } = { locked: false },
): Promise<StoppedRunningTurn> {
  const run = async (): Promise<StoppedRunningTurn> => {
    const { runtime } = await conversationRuntime(conversationId);
    // A stuck agent (its CLI wedged holding a turn) will never take it: stop
    // it as it stands rather than wait out the bound.
    if (waitingFor !== STUCK_TURN_WAITING_FOR)
      await awaitTypedTurnTaken(conversationId, runtime);
    const queued = await listTypedTurns(conversationId);
    const { returnedPromptUuids, relaunchFailure } = await runtime.stop(
      conversationId,
      async (promptUuids) => {
        const turns = await turnsByPromptUuids(conversationId, promptUuids);
        // Every send an agent takes is a ledger row confirmed with its uuid:
        // one without a row is a ledger hole, and taking it out of the session
        // would lose its text — say so while the session still holds it.
        const missing = promptUuids.filter(
          (uuid) => !turns.some((turn) => turn.promptUuid === uuid),
        );
        if (missing.length > 0) {
          throw new Error(
            `Stop would take turn ${missing.join(", ")} out of conversation ${conversationId}, but no ledger turn was confirmed as it`,
          );
        }
        return !turns.some((turn) => staysOnStop(turn.kind));
      },
    );
    const returned = await returnTurnsByPromptUuids(
      conversationId,
      returnedPromptUuids,
    );
    // Typed before, held now, in the order the agent had them. Any other held
    // turn (sent meanwhile, the conversation starting) is not this Stop's.
    const held = await listHeldTurns(conversationId);
    const unqueued = queued.flatMap(
      ({ id }) => held.find((turn) => turn.id === id) ?? [],
    );
    if (returnedPromptUuids.length > 0)
      returned.push(
        ...(await returnHeldTurns(conversationId, {
          mayTake: ({ id }) => unqueued.some((turn) => turn.id === id),
        })),
      );
    // Never fails the Stop, whose text would be lost with it: a failed turn
    // says so on its card, one still held is the backstop flush's.
    await deliverHeldLocked(
      conversationId,
      unqueued.filter((turn) => !returned.some((r) => r.id === turn.id)),
    );
    return {
      text: draftOf(returned),
      relaunchFailure,
      unqueued: unqueued.map((turn) => turn.id),
    };
  };
  return locked ? run() : withTerminal(conversationId, run);
}

/**
 * How long Stop waits for an idle agent to take the turn typed into it — the
 * bound the sdk runtime gives an agent's start (its CLI's initialize), since
 * the turn waiting is usually the launch prompt riding that start.
 */
const TYPED_TURN_TAKE_MS = 60_000;

/** Stop waited out {@link TYPED_TURN_TAKE_MS} for a typed turn its agent never took. */
export class TypedTurnNotTakenError extends Error {
  constructor(conversationId: string) {
    super(
      `Stop: conversation ${conversationId}'s agent was handed a turn and neither took it nor gave it back within ${TYPED_TURN_TAKE_MS / 1000} s`,
    );
    this.name = "TypedTurnNotTakenError";
  }
}

/**
 * A turn typed into an agent that is not running one is about to start, but
 * has not yet: an interrupt now finds nothing to stop, and the turn then runs
 * in full (the Home tour's first request, stopped the second its agent came
 * up). Wait for the agent to take it (`accepted`) — or the ledger to settle it
 * otherwise (the agent went away: `dropped`) — so the interrupt that follows
 * stops it, and Stop's rewind hands it back. Push-based: re-read on each of
 * the ledger's status-evidence signals for this conversation. Only the oldest
 * is waited for: one queued behind it, or behind a turn already running, starts
 * after the turn the interrupt has to stop.
 */
async function awaitTypedTurnTaken(
  conversationId: string,
  runtime: ConversationRuntime,
): Promise<void> {
  const [first] = await listTypedTurns(conversationId);
  if (first === undefined) return;
  const inspection = (await runtime.inspect([conversationId])).get(
    conversationId,
  );
  if (
    inspection?.kind !== "live" ||
    inspection.info.dead ||
    inspection.info.workingOn === "turn"
  )
    return;
  let wake = (): void => {};
  const unsubscribe = onStatusEvidence((id) => {
    if (id === conversationId) wake();
  });
  try {
    await withDeadline(
      (async () => {
        for (;;) {
          // Armed before the read, so a signal landing during it is not lost.
          const signalled = new Promise<void>((resolve) => (wake = resolve));
          if ((await getTurn(first.id))?.state !== "typed") return;
          await signalled;
        }
      })(),
      TYPED_TURN_TAKE_MS,
      () => new TypedTurnNotTakenError(conversationId),
    );
  } finally {
    unsubscribe();
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Send one `typing` row to its agent and record that it is `typed`. The caller is
 * the conversation's terminal writer.
 *
 * A hibernated conversation is resumed first, which stamps `resumingSince`
 * (its status stays `waiting`); the row is then held like any turn sent while
 * the agent comes up, and the flush delivers it once the agent answers. A resume that is refused fails the
 * turn: falling through would send it to an agent that is not there. The
 * agent's start runs after the resume returns: one that fails re-hibernates the
 * row and tells the user, and the held turn waits for the next resume, which
 * flushes it (as for any resume whose process ended — status-reconciler).
 *
 * `resumeStopped`: a stopped (`gone` / `done`) conversation is resumed the
 * same way (Resume: status back to `starting`), and the row held for the flush.
 */
async function deliverLocked(
  turn: TurnRow,
  { resumeStopped }: { resumeStopped: boolean },
): Promise<TurnRow> {
  const conversationId = turn.conversationId;
  try {
    if (resumeStopped) await resumeIfStopped(conversationId);
    const resumed = await ensureResumed(conversationId);
    if (resumed.kind === "blocked") {
      throw new ResumeBlockedError(resumed.reason, resumed.message);
    }
    if (await holdIfStarting(turn.id)) {
      return (await getTurn(turn.id)) ?? turn;
    }
    await typeInto(turn);
  } catch (err) {
    await applyTurnEvent(turn.id, { kind: "failed", error: messageOf(err) });
    throw err;
  }
  return applyTurnEvent(turn.id, { kind: "typed" });
}

/**
 * Send the row's text. An answer goes through `answerPrompt` (withdraw the
 * question, then send). So does a turn sent while a question waits: the user
 * chose to say something else, and the agent would otherwise read it as the
 * answer.
 */
async function typeInto(turn: TurnRow): Promise<void> {
  const id = turn.conversationId;
  const { waitingFor, runtime } = await conversationRuntime(id);
  const outgoing: OutgoingTurn = { turnId: turn.id, text: turn.typedText };
  if (turn.kind === "answer" || waitingFor === QUESTION_WAITING_FOR)
    return runtime.answerPrompt(id, outgoing, {
      explainWithdrawal: turn.kind !== "answer",
    });
  return runtime.send(id, outgoing);
}
