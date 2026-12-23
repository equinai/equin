import { submitTurn, type TurnContent } from "@plugins/conversations/server";
import type { TurnRow } from "@plugins/conversations/plugins/turn-ledger/server";
import type { HeldTurn } from "./readiness";

/** The kinds an automatic sender types: none of them resumes a stopped
 * conversation (turn-ledger's `resumesStopped`). */
export type AutomaticTurnKind = "event" | "compact";

/** The conversation is stopped: the same answer readiness gives for it. */
export type StoppedTurn = Extract<HeldTurn, { reason: "stopped" }>;

export type AutomaticSubmitOutcome =
  | { kind: "submitted"; turn: TurnRow }
  | { kind: "not-found" }
  /** Nothing was recorded or typed: the conversation stopped (`gone` /
   * `done`) after the sender's readiness said `ready`. */
  | StoppedTurn;

/**
 * Submit an automatic turn — the second half of every automatic send, after
 * `automaticTurnReadiness` said `ready`. The conversation can still stop in
 * between (an agent that closes as its turn ends: `exit_clean`), and the
 * ledger then refuses the turn. That refusal comes back as the same `held:
 * stopped` readiness would have answered a moment later, so a sender handles
 * it where it already handles a stopped conversation — never as a throw its
 * job would retry five times (report-1796004191-t61yu7, self-compact.send on a
 * conversation that had just closed).
 */
export async function submitAutomaticTurn(
  conversationId: string,
  turn: TurnContent & { kind: AutomaticTurnKind },
): Promise<AutomaticSubmitOutcome> {
  const out = await submitTurn(conversationId, { ...turn, from: "app" });
  if (out.kind === "stopped")
    return { kind: "held", reason: "stopped", status: out.status };
  return out;
}
