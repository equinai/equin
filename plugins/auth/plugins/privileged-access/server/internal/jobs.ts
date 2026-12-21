import { z } from "zod";
import { db } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { defineRetention } from "@plugins/infra/plugins/retention/server";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { conversationIdKind } from "@plugins/tasks/plugins/task-ids/core";
import { notifyGrantsChanged } from "./permissions";
import { closeConversationGrants, closeGrant, readGrant } from "./grants";
import {
  _mainWriteWatch,
  _privilegedApproverChanges,
  _privilegedAudit,
} from "./tables";

/**
 * Close a window once its time ran out (enqueued at approval for its
 * `expiresAt`). The gate already refuses an expired token on its own; this
 * makes the record say so, so the card and the list read Closed.
 */
export const expireWindowJob = defineJob({
  name: "privileged-access.window-expire",
  description:
    "Closes an agent's granted permission when its time runs out (enqueued for its expiry when it is approved).",
  hold: "instant",
  input: z.object({ grantId: z.string() }),
  event: z.never(),
  dedup: "none",
  run: async ({ input }) => {
    const grant = await readGrant(db, input.grantId);
    if (grant?.state !== "open" || grant.expiresAt === null) return;
    // The window's end is a wall-clock instant the user was shown.
    if (grant.expiresAt.getTime() > wallNow("expiry")) return;
    const closed = await closeGrant(db, grant.id, "expired", new Date());
    if (closed !== null) notifyGrantsChanged([closed]);
  },
});

/** A conversation that closed (`done`: exit_clean, closed) holds no window any more. */
export const closeOnSessionEndJob = defineJob({
  name: "privileged-access.session-ended",
  description:
    "Closes a conversation's privileged windows and waiting requests when the conversation closes.",
  hold: "instant",
  input: z.object({}),
  dedup: "none",
  event: z
    .object({ conversationId: z.string(), status: z.string() })
    .passthrough(),
  when: (event) => event.status === "done",
  run: async ({ event }) => {
    if (event === undefined) return;
    notifyGrantsChanged(
      await closeConversationGrants(
        db,
        conversationIdKind.parse(event.conversationId),
        "session-ended",
        new Date(),
      ),
    );
  },
});

/**
 * The watch list keeps 30 days: each row is a (route, caller, user agent)
 * counted, so a caller that stopped ages out.
 */
export const watchRetention = defineRetention({
  table: _mainWriteWatch,
  column: "lastSeenAt",
  ttlDays: 30,
  perWorktree: true,
});

/**
 * The audit keeps a year: grants are rare (a few a week at most), and each
 * write under a window is one row, bounded by the window's length.
 */
export const auditRetention = defineRetention({
  table: _privilegedAudit,
  column: "at",
  ttlDays: 365,
  perWorktree: true,
});

/**
 * Applied approver changes keep 30 days: a box takes one only until it
 * expires (APPROVERS_CHANGE_TTL_MS, an hour), and after that it is history the
 * audit already holds.
 */
export const approverChangesRetention = defineRetention({
  table: _privilegedApproverChanges,
  column: "appliedAt",
  ttlDays: 30,
  perWorktree: true,
});
