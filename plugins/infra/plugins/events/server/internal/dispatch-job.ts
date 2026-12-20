import { z } from "zod";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import {
  enqueueDeliveries,
  resolveDelivery,
  type ResolvedDelivery,
  TriggerDeliverySchema,
} from "./deliver";

// The outbox of a transactional emit: ONE row per emission, carrying every
// matched trigger whose target cannot be enqueued on the emitter's own
// transaction (a keyed or singleton target — see `defersToOutbox`). The row
// commits or rolls back with the emitter's writes; this job then enqueues the
// targets in one queue write (`enqueueDeliveries`), outside every caller's
// locks.
//
// It also carries every matched trigger whose target job the emitting process
// did not load and may not judge gone — an `exec` child, which often starts
// only its own job's closure (`deliver.ts`, `process-role.ts`): this run,
// in the schema owner's queue, resolves it against the whole registry.
//
// Every other target — any target of an emit without a transaction, and a
// `dedup: "none"` target of one with — is enqueued inline by emit() and never
// passes through here. (Until 2026-11 every matched trigger had a row of its
// own here, doubling every event-triggered run.)
//
// The single-delivery input is the old per-trigger shape, kept so a row queued
// before the batch shape (a running backend's, or one copied into a forked
// worktree DB) still drains.
export const eventsDispatchJob = defineJob({
  name: "events.dispatch",
  description:
    "Delivers a transactional event to its keyed subscribers once the emitter's transaction committed, by queueing each subscribed job.",
  internal: true,
  // instant: routing only — resolve each target, validate, enqueue. The
  // targets' EXECUTION lands in whatever class each declares.
  hold: "instant",
  input: z.union([
    z.object({ deliveries: z.array(TriggerDeliverySchema).min(1) }),
    TriggerDeliverySchema,
  ]),
  event: z.never(),
  dedup: "none",
  run: async ({ input }) => {
    // One queue write for every target that resolves. A failure throws and
    // the row retries, re-delivering every target: a keyed or singleton one
    // replaces its still-pending row; a `dedup: "none"` one (deferred by an
    // `exec` child) is delivered at least once — a failure after the write
    // (a oneShot row's delete) enqueues it again.
    const deliveries = "deliveries" in input ? input.deliveries : [input];
    const resolved: ResolvedDelivery[] = [];
    for (const d of deliveries) {
      const r = resolveDelivery(d);
      if (r.kind === "deliver") resolved.push(r);
      // Only a process that owns the schema runs the queue, and it judges
      // every unknown target itself — a deferral here means the outbox ran
      // where its targets cannot be told apart from gone ones.
      else if (r.kind === "defer") {
        throw new Error(
          `[events] events.dispatch ran in a process that does not own the schema; cannot judge job "${d.jobName}" (trigger ${d.triggerId}, event "${d.eventName}")`,
        );
      }
    }
    if (resolved.length > 0) await enqueueDeliveries(resolved);
  },
});
