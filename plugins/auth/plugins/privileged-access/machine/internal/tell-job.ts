import { z } from "zod";
import { afterTurn } from "@plugins/conversations/server";
import { db } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import {
  closeGrant,
  findPermission,
  notifyGrantsChanged,
  readGrant,
  type AnyPermission,
  type GrantRecord,
} from "../../server";
import {
  alwaysText,
  closedByUserText,
  doneText,
  openedText,
  ranOutText,
  tellAgent,
} from "./tell";

/**
 * Tell an agent about something the launcher applies (a permission's
 * `atNextStart`) once its current turn is over. The turn that tells it is what
 * restarts it: typed into a running turn it is folded into that turn, and the
 * agent would read "you may" in a process that still may not. An agent that
 * already ended its turn, as it was told to, is told at once.
 */
export const tellAfterTurnJob = defineJob({
  name: "privileged-access.tell-after-turn",
  description:
    "Tells an agent, once its current turn ends, what the user granted it when that only applies to a restarted agent (a folder on its write list), and what came of an act equin did for it once.",
  // The wait returns from `run`; what is left is one turn's delivery, which
  // restarts the agent.
  hold: "seconds",
  input: z.object({
    conversationId: z.string(),
    taskId: z.string(),
    say: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("grant"), grantId: z.string() }),
      z.object({ kind: z.literal("closed"), grantId: z.string() }),
      z.object({ kind: z.literal("done"), grantId: z.string() }),
      z.object({ kind: z.literal("text"), text: z.string() }),
    ]),
  }),
  event: z.never(),
  dedup: "none",
  run: async ({ input, ctx }) => {
    await afterTurn(ctx, input.conversationId);
    await ctx.step("tell", async () => {
      const { say } = input;
      if (say.kind === "text") {
        await tellIfThere(
          {
            conversationId: conversationIdKind.parse(input.conversationId),
            taskId: taskIdKind.parse(input.taskId),
          },
          say.text,
        );
        return;
      }
      const grant = await readGrant(db, say.grantId);
      if (grant === null) return;
      if (say.kind === "done") {
        await tellIfThere(grant, doneText(grant));
        return;
      }
      if (say.kind === "closed") {
        await tellIfThere(
          grant,
          closedByUserText(findPermission(grant.permission), grant),
        );
        return;
      }
      if (grant.closeReason === "always") {
        await tellIfThere(grant, alwaysText(declared(grant), grant));
        return;
      }
      // Its time ran out while the turn ran: the agent was never told it had it.
      if (grant.closeReason === "expired") {
        await tellIfThere(grant, ranOutText(grant));
        return;
      }
      // Closed while the turn ran (handed back, Close now): the close said so
      // already.
      if (grant.state !== "open" || grant.expiresAt === null) return;
      const told = await tellAgent(
        grant,
        openedText(declared(grant), grant, {
          token: null,
          expiresAt: grant.expiresAt,
        }),
      );
      if (told.kind === "delivered") return;
      const closed = await closeGrant(
        db,
        grant.id,
        "not-delivered",
        new Date(),
      );
      if (closed !== null) notifyGrantsChanged([closed]);
    });
  },
});

/** Tell the agent, when there still is one: nobody left needs no telling, but one still waiting that could not be reached is a failure. */
async function tellIfThere(
  to: Pick<GrantRecord, "conversationId" | "taskId">,
  text: string,
): Promise<void> {
  const told = await tellAgent(to, text);
  if (told.kind === "not-delivered" && told.waiting === true)
    throw new Error(
      `${to.conversationId} waits for an answer it could not be given: ${told.message}`,
    );
}

function declared(grant: GrantRecord): AnyPermission {
  const permission = findPermission(grant.permission);
  if (permission === null)
    throw new Error(
      `grant ${grant.id} was approved for ${grant.permission}, which no plugin declares`,
    );
  return permission;
}

/** How a `once` grant's act ended, as its agent reads it. */
export interface OnceEnd {
  result: string;
  /** The user stopped it while it ran. */
  stoppedByUser?: boolean;
}

/**
 * A `once` permission's act ended — done, failed, stopped or lost: close its
 * grant with what came of it, and queue the turn that tells its agent, in one
 * transaction. The first end wins; a later one (a job replayed) does nothing.
 */
export async function finishOnce(grantId: string, end: OnceEnd): Promise<void> {
  const closed = await db.transaction(async (tx) => {
    const grant = await closeGrant(
      tx,
      grantId,
      end.stoppedByUser === true ? "user" : "used",
      new Date(),
      end.result,
    );
    if (grant === null) return null;
    await tellAfterTurnJob.enqueue(
      {
        conversationId: grant.conversationId,
        taskId: grant.taskId,
        say: { kind: "done", grantId: grant.id },
      },
      { tx },
    );
    return grant;
  });
  if (closed !== null) notifyGrantsChanged([closed]);
}

/** Queue the telling of `grant`'s answer for the end of its agent's turn. */
export async function tellGrantAfterTurn(grant: GrantRecord): Promise<void> {
  await tellAfterTurnJob.enqueue({
    conversationId: grant.conversationId,
    taskId: grant.taskId,
    say: { kind: "grant", grantId: grant.id },
  });
}

/**
 * Queue the telling that the user closed `grant` for the end of its agent's
 * turn: that turn is what restarts the agent without it, so typed into a
 * running one it would leave its background work writing.
 */
export async function tellClosedAfterTurn(grant: GrantRecord): Promise<void> {
  await tellAfterTurnJob.enqueue({
    conversationId: grant.conversationId,
    taskId: grant.taskId,
    say: { kind: "closed", grantId: grant.id },
  });
}

/** Wake the agent of `conversationId` with `text` once its current turn ends, restarted when a launch now would differ. */
export async function wakeAfterTurn(
  asker: { conversationId: string; taskId: string },
  text: string,
): Promise<void> {
  await tellAfterTurnJob.enqueue({
    conversationId: asker.conversationId,
    taskId: asker.taskId,
    say: { kind: "text", text },
  });
}
