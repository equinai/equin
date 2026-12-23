import {
  returnsToDraft,
  takenBackLaunches,
} from "@plugins/conversations/plugins/turn-ledger/core";
import {
  citableTurns,
  turnsOfSends,
  type TurnRow,
} from "@plugins/conversations/plugins/turn-ledger/server";
import type { CutResult } from "./transcript-cut";

// What a turn taken back hands to the composer. Its text is recorded as the
// user's words when sent, so it is the ledger's to say — by each turn's kind —
// never the transcript line's, which also holds the app's messages.

/** What of these taken-back turns goes to the composer, or null. */
export function draftOf(turns: readonly TurnRow[]): string | null {
  const texts = turns
    .filter((turn) => returnsToDraft(turn.kind) && turn.text.trim() !== "")
    .map((turn) => turn.text);
  return texts.length > 0 ? texts.join("\n\n") : null;
}

/** What a rewind or a fork hands to the composer for the message it cuts at. */
export interface CutDraft {
  /** "" when nothing of it is the user's draft (a wrap-up they clicked). */
  text: string;
  /**
   * The texts whose words a message sent from that composer may repeat without
   * the user having typed them, and which `into`'s own ledger does not say:
   * recorded there (`recordUntypedDrafts`).
   */
  untyped: readonly string[];
}

/**
 * The draft of the message a cut removes, for the composer of `into` (null: a
 * conversation about to be created), with what is known of who wrote it:
 * - a `launch` prompt: its row does not say who wrote it;
 * - a `turn`: the user's, except what it repeats of a launch prompt taken back
 *   in the conversation it was sent in;
 * - no ledger row (older than the ledger, or swept): the line's own text, of
 *   which nothing is known to be the user's. A question's answer has none
 *   either, but goes back to its form, never to the composer.
 */
export async function cutDraft(
  cut: Pick<
    Extract<CutResult, { ok: true }>,
    "messageSends" | "messageText" | "isAnswer"
  >,
  into: string | null,
): Promise<CutDraft> {
  if (cut.isAnswer) return { text: cut.messageText, untyped: [] };
  const turns = await turnsOfSends(cut.messageSends);
  if (turns.length === 0)
    return { text: cut.messageText, untyped: [cut.messageText] };
  const elsewhere = turns.filter(
    (turn) => returnsToDraft(turn.kind) && turn.conversationId !== into,
  );
  const untyped = elsewhere
    .filter((turn) => turn.kind === "launch")
    .map((turn) => turn.text);
  for (const id of new Set(elsewhere.map((turn) => turn.conversationId)))
    untyped.push(
      ...takenBackLaunches(await citableTurns(id)).map((turn) => turn.text),
    );
  return { text: draftOf(turns) ?? "", untyped };
}
