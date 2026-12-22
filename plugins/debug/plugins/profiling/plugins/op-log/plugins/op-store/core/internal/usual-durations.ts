import { z } from "zod";
import type { OpPhaseId } from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";
import { clockParam, liveValue } from "@plugins/network/plugins/live/core";
import { wholeList } from "@plugins/packages/plugins/list-bound/core";
import { OPS_ON_THIS_MACHINE } from "./resources";
import { OpKindSchema } from "./schemas";

/** How many whole days before today the usual durations look back. */
export const USUAL_WINDOW_DAYS = 7;

/** The reader's day: what moves the window on when no op closes. */
export const USUAL_DURATIONS_TODAY = clockParam.day();

const UsualDurationsSchema = z.object({
  kinds: wholeList(
    z.object({
      kind: OpKindSchema,
      /** Median length of the whole op, from asked for to ended, waits included. */
      totalMs: z.number(),
      /** One entry per phase at least one of those ops went through. */
      phases: wholeList(
        z.object({
          /** An `OpPhaseId`; a string, so a renamed phase never fails the read. */
          id: z.string(),
          /** Median of the phase's `ownMs` (waits in the middle of it left out). */
          ownMs: z.number(),
        }),
        { reason: "the phases of one kind of op — a closed table of a few" },
      ),
    }),
    { reason: "one entry per kind of op — a closed list of eight" },
  ),
});
export type UsualDurations = z.infer<typeof UsualDurationsSchema>;

/**
 * How long each kind of op, and each of its phases, usually takes on this
 * machine: medians over the successful ops of the last `USUAL_WINDOW_DAYS`
 * days, opportunistic ones left out (they run at low priority). Recomputed when
 * an op closes. Read it through `usualTotalMs` / `usualPhaseMs`:
 * `useLive(usualDurations, { today: useClockParam(USUAL_DURATIONS_TODAY) })`.
 */
export const usualDurations = liveValue("op-store.usual-durations", {
  schema: UsualDurationsSchema,
  params: { today: USUAL_DURATIONS_TODAY },
  needsMachine: OPS_ON_THIS_MACHINE,
});

/** The usual length of a `kind`, or `null` when none succeeded lately. */
export function usualTotalMs(
  usual: UsualDurations,
  kind: OpKind,
): number | null {
  return usual.kinds.find((k) => k.kind === kind)?.totalMs ?? null;
}

/**
 * The usual length of one phase of a `kind` — compare with `OpPhase.ownMs` —
 * or `null` when no recent success went through it.
 */
export function usualPhaseMs<K extends OpKind>(
  usual: UsualDurations,
  kind: K,
  phase: OpPhaseId<K>,
): number | null {
  const ofKind = usual.kinds.find((k) => k.kind === kind);
  return ofKind?.phases.find((p) => p.id === phase)?.ownMs ?? null;
}
