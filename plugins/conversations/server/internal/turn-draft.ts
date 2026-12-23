import { returnsToDraft } from "@plugins/conversations/plugins/turn-ledger/core";
import {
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

/**
 * The text a rewind or a fork hands back for the message it cuts at: "" when
 * nothing of it is the user's draft (a wrap-up they clicked). The line's own
 * text when no ledger row stands for it: a question's answer (it goes back to
 * its form), or a message whose row is gone (before the ledger, or swept).
 */
export async function cutDraft(
  cut: Extract<CutResult, { ok: true }>,
): Promise<string> {
  const turns = await turnsOfSends(cut.messageSends);
  return turns.length > 0 ? (draftOf(turns) ?? "") : cut.messageText;
}
