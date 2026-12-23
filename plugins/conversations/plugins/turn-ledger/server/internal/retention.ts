import { and, eq, inArray, not, or } from "drizzle-orm";
import { defineRetention } from "@plugins/infra/plugins/retention/server";
import { SETTLED_TURN_STATES, USER_WORDS_TURN_KINDS } from "../../core";
import { _conversationTurns } from "./tables";

// A turn is worth keeping while it is still on its way, plus a week to debug
// how it ended. Only rows nothing will move again are swept: a held, typing,
// typed or failed row stays until it settles or its conversation
// is deleted (the FK cascade). Per worktree: the table lives in each fork.
//
// Except what a claim that "the user asked" is checked against
// (`citableTurns`, tasks/task-request) — an accepted `turn`, and the `launch`
// however it settled (one taken back tells its words from the user's own):
// kept for the conversation's life, since a supervisor's conversation runs
// for weeks and the ask it files from may be its first turn or its launch
// prompt. A few hundred `turn` rows a week on main (2026-12-18: 256 in 7
// days) plus one `launch` per conversation, gone with their conversation.
/** The rows the sweep may delete once old enough (exported for its test). */
export const sweepableTurns = and(
  inArray(_conversationTurns.state, [...SETTLED_TURN_STATES]),
  not(
    or(
      eq(_conversationTurns.kind, "launch"),
      and(
        inArray(_conversationTurns.kind, [...USER_WORDS_TURN_KINDS]),
        eq(_conversationTurns.state, "accepted"),
      ),
    )!,
  ),
)!;

export const conversationTurnsRetention = defineRetention({
  table: _conversationTurns,
  column: "updatedAt",
  ttlDays: 7,
  perWorktree: true,
  where: sweepableTurns,
});
