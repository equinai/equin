import { defineServerContribution } from "@plugins/framework/plugins/server-core/core";
import { CarryToken } from "./carry";

/** How a claimed task's successor is launched. */
export interface HandoffSuccessor {
  /**
   * Launch the task that continues `fromTaskId`'s work, taking its pending
   * hand-off (`pendingHandoffOf` + `consumeHandoff`, on the launch's
   * transaction) — or do nothing when another launch took it first. Runs
   * once the ending task settled. The model it launches with is the taken
   * hand-off's (`TakenHandoff.model`), so no launcher can pass another.
   */
  open: (fromTaskId: string) => Promise<void>;
}

/**
 * Where a hand-off goes when its successor is not the default continuation
 * (a new task beside the old one, same title, mandate and brief): a
 * background supervisor launches its next session. `claim` answers `null` for a
 * task it has nothing to do with. At most one successor may claim a task.
 */
export interface HandoffSuccessorEntry {
  /** Unique (diagnostics). */
  id: string;
  claim: (fromTaskId: string) => Promise<HandoffSuccessor | null>;
}

const SuccessorToken = defineServerContribution<HandoffSuccessorEntry>(
  "handoffSuccessor",
  { docLabel: (s) => s.id },
);

/**
 * `Handoff.Successor({ id, claim })` — who launches a claimed task's
 * successor; `Handoff.Carry({ id, carry })` — what else a successor takes
 * over.
 */
export const Handoff = { Successor: SuccessorToken, Carry: CarryToken };

/**
 * The one successor claiming `fromTaskId`, or `null` when none does (the
 * default continuation). Two claims throw: which one runs would be an
 * accident of load order.
 */
export async function claimOf(
  fromTaskId: string,
  successors: readonly HandoffSuccessorEntry[] = SuccessorToken.getContributions(),
): Promise<HandoffSuccessor | null> {
  const claims: { id: string; successor: HandoffSuccessor }[] = [];
  for (const s of successors) {
    const successor = await s.claim(fromTaskId);
    if (successor !== null) claims.push({ id: s.id, successor });
  }
  if (claims.length > 1)
    throw new Error(
      `Handoff successors ${claims.map((c) => `"${c.id}"`).join(", ")} all claim ${fromTaskId}; at most one may.`,
    );
  return claims[0]?.successor ?? null;
}
