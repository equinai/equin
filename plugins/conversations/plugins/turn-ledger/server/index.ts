import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import { turnIdKind } from "../core";
import { conversationTurnsServed } from "./internal/resource";
import { userTurnSent } from "./internal/tables-user-turn-sent-event";
import { conversationTurnsRetention } from "./internal/retention";
import { orphanedTypingWarmup } from "./internal/orphaned-typing";

export {
  acceptTurn,
  applyTurnEvent,
  citableTurns,
  confirmTurn,
  pendingTurnsSince,
  recordUntypedDrafts,
  dropTypedTurns,
  getTurn,
  hasHeldTurns,
  holdIfStarting,
  latestPersonTurnAt,
  latestSubmitAt,
  listHeldTurns,
  resolvePromptSubmit,
  returnHeldTurns,
  hasTurnInFlight,
  listTypedTurns,
  returnTurnsByPromptUuids,
  returnTurnsSince,
  turnsByPromptUuids,
  turnsOfSends,
} from "./internal/store";
export { onStatusEvidence } from "./internal/status-evidence-signal";
export type {
  AcceptOutcome,
  LedgerTx,
  NewTurn,
  TurnRow,
} from "./internal/store";
export type { TurnEvent } from "./internal/transition";
export { userTurnSent } from "./internal/tables-user-turn-sent-event";
export type { UserTurnSentPayload } from "./internal/tables-user-turn-sent-event";

export default {
  description:
    "The turn ledger's backend: the conversation_turns table (one row per turn sent to an agent, its state moved only by applyTurnEvent's pure transition), the accept that holds a turn while its conversation starts, confirmTurn (the agent's confirmation that it took a turn, applied to that row by the turn id it echoed, with the transcript line's uuid; resolvePromptSubmit is its temporary equality-matched fallback for an agent started before turn ids), Stop's and rewind's returnTurnsByPromptUuids (the turns taken back, by the uuids their transcript line holds), the turn-ledger.turns live collection, the conversation.userTurnSent event (emitted once the agent confirmed a user's turn) citableTurns (the user's messages and the launch prompt of a conversation — what a claim that the user asked is checked against, matched by core's findUserTurnSaying / findLaunchTurnSaying) and the 7-day retention sweep of settled rows, which keeps the accepted messages and the launch prompt.",
  register: [userTurnSent, conversationTurnsRetention, orphanedTypingWarmup],
  contributions: [
    IdKinds.Kind({ kind: turnIdKind }),
    ...conversationTurnsServed.declare,
  ],
} satisfies ServerPluginDefinition;
