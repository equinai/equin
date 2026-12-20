import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import type { ClockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import {
  MAX_CHECKOUT_STEPS,
  type AgentLaunchPhase,
  type CheckoutSourceKind,
  type CheckoutStep,
  type LaunchMarks,
  type JudgedLaunch,
  type LaunchCheck,
} from "../../core";
import { launches } from "./tables";
import { launchMarked } from "./tables-launch-marked";

// The launch record's writers. Every mark is first-wins — `new || marks`
// (jsonb concatenation: the right side's keys win) — so a retried spawn, a
// re-requested checkout or a replayed events file never moves an instant
// already recorded. Every mark is a ClockStamp taken where the instant
// happened (never a wall instant paired with a sleep read later), so the
// stats can take the machine's sleep out of each stretch. The callers read
// the clocks (they run on the computer); this barrel stays portable — it
// also serves the launches window, which a browser host answers.

const t = launches.table;

function mergeFirstWins(marks: LaunchMarks) {
  return sql`${JSON.stringify(marks)}::jsonb || ${t.marks}`;
}

/**
 * The spawn job's body runs: open the conversation's launch record, from its
 * request (the conversation's creation — a row's wall instant, which the spawn
 * stamps from the sleep its process saw since: machine-sleep's
 * `stampOfWallInstant`). A retry finds it open and keeps it.
 */
export async function openLaunch(
  conversationId: string,
  attemptId: string,
  at: { requested: ClockStamp; spawnStarted: ClockStamp },
): Promise<void> {
  await db
    .insert(t)
    .values({
      conversationId,
      attemptId,
      requestedAt: new Date(at.requested.wallMs),
      marks: { requested: at.requested, "spawn-started": at.spawnStarted },
      checkoutSteps: [],
      checkoutSource: null,
      abandonedAt: null,
      judgedChecks: [],
    })
    .onConflictDoNothing();
}

/**
 * The checkout child booted: when its process started (before its slot wait
 * and boot — sleep-clock's `processStartStamp`) and when its run body began.
 * Written before the checkout, so a checkout that hangs still shows where it
 * is.
 */
export async function markCheckoutBooted(
  conversationId: string,
  at: { childStarted: ClockStamp; booted: ClockStamp },
): Promise<void> {
  await db
    .update(t)
    .set({
      marks: mergeFirstWins({
        "prepare-child-started": at.childStarted,
        "prepare-booted": at.booted,
      }),
    })
    .where(eq(t.conversationId, conversationId));
}

/**
 * The checkout child's checkout ended: its steps, and how it was made. A
 * later run (a re-request) leaves an ended checkout's record as it was.
 */
export async function markCheckoutEnded(
  conversationId: string,
  ended: {
    ended: ClockStamp;
    steps: readonly CheckoutStep[];
    source: CheckoutSourceKind;
  },
): Promise<void> {
  await db
    .update(t)
    .set({
      marks: mergeFirstWins({ "prepare-ended": ended.ended }),
      checkoutSteps: ended.steps.slice(0, MAX_CHECKOUT_STEPS),
      checkoutSource: ended.source,
    })
    .where(
      and(
        eq(t.conversationId, conversationId),
        sql`NOT (${t.marks} ? 'prepare-ended')`,
      ),
    );
}

/**
 * The checkout child's run ended well: announce the launch's `prepare-ended`
 * (`launchMarked`) — from the BACKEND (the prepare job's `onEnded`), never
 * from the child that wrote it. An event is delivered by the emitting
 * process's job registry, and the child boots only its own closure: its
 * delivery would find no judge job there and remove the binding as stale
 * (infra/events' self-heal). Announced only when the record holds the mark.
 */
export async function announceCheckoutEnded(
  conversationId: string,
): Promise<void> {
  const [row] = await db
    .select({ conversationId: t.conversationId })
    .from(t)
    .where(
      and(
        eq(t.conversationId, conversationId),
        sql`${t.marks} ? 'prepare-ended'`,
      ),
    );
  if (row !== undefined)
    await launchMarked.emit({ conversationId, instant: "prepare-ended" });
}

/**
 * The spawn gave up before its agent started (dead-lettered, or Claude Code
 * missing): the record stays as far as it got, and no later process claims
 * it. A launch whose agent already started keeps its claim.
 */
export async function abandonLaunch(conversationId: string): Promise<void> {
  await db
    .update(t)
    .set({ abandonedAt: new Date() })
    .where(
      and(
        eq(t.conversationId, conversationId),
        isNull(t.agentPid),
        isNull(t.abandonedAt),
      ),
    );
}

/**
 * The agent process reported a launch phase (its events file), stamped by
 * the agent as it wrote the line (an older agent's line has no sleep half:
 * its stretches read as wall time). `started`
 * claims the launch for its process — only the first process does; every
 * later phase marks it only when it comes from that process, so a resume
 * days later never fills in what the launch's own agent did not report — nor
 * claims a launch whose spawn gave up (`abandonLaunch`).
 * A conversation with no launch record (one started before records, or by a
 * resume) writes nothing.
 */
export async function markAgentLaunchPhase(
  conversationId: string,
  pid: number,
  phase: AgentLaunchPhase,
  at: ClockStamp,
): Promise<void> {
  const marks: LaunchMarks = { [phase]: at };
  const landed =
    phase === "agent-started"
      ? await db
          .update(t)
          .set({ marks: mergeFirstWins(marks), agentPid: pid })
          .where(
            and(
              eq(t.conversationId, conversationId),
              isNull(t.agentPid),
              isNull(t.abandonedAt),
            ),
          )
          .returning({ conversationId: t.conversationId })
      : await db
          .update(t)
          .set({ marks: mergeFirstWins(marks) })
          .where(
            and(
              eq(t.conversationId, conversationId),
              eq(t.agentPid, pid),
              sql`NOT (${t.marks} ? ${phase})`,
            ),
          )
          .returning({ conversationId: t.conversationId });
  if (landed.length > 0)
    await launchMarked.emit({ conversationId, instant: phase });
}

/**
 * The spawn job typed the launch's prompt into its agent (the oldest held
 * turn, once the workspace's prepare returned). Written by the backend, so
 * it announces itself (`launchMarked`) like the agent's phases. First-wins:
 * a retried spawn that types nothing writes nothing.
 */
export async function markLaunchPromptTyped(
  conversationId: string,
  at: ClockStamp,
): Promise<void> {
  const marks: LaunchMarks = { "prompt-typed": at };
  const landed = await db
    .update(t)
    .set({ marks: mergeFirstWins(marks) })
    .where(
      and(
        eq(t.conversationId, conversationId),
        sql`NOT (${t.marks} ? 'prompt-typed')`,
      ),
    )
    .returning({ conversationId: t.conversationId });
  if (landed.length > 0)
    await launchMarked.emit({ conversationId, instant: "prompt-typed" });
}

/**
 * One launch's record as the judges read it, or `undefined` when the
 * conversation has none (one launched before records, or not by a spawn).
 */
export async function readLaunch(
  conversationId: string,
): Promise<JudgedLaunch | undefined> {
  return launches.get(conversationId);
}

/**
 * Claim one judgement of a launch (slow-launch's judge): true for the one
 * caller that adds it to `judgedChecks`, false once it was claimed — so a
 * check two events make ready is filed once.
 */
export async function claimLaunchCheck(
  conversationId: string,
  check: LaunchCheck,
): Promise<boolean> {
  const claimed = await db
    .update(t)
    .set({
      judgedChecks: sql`${t.judgedChecks} || ${JSON.stringify([check])}::jsonb`,
    })
    .where(
      and(
        eq(t.conversationId, conversationId),
        sql`NOT (${t.judgedChecks} ? ${check})`,
      ),
    )
    .returning({ conversationId: t.conversationId });
  return claimed.length > 0;
}
