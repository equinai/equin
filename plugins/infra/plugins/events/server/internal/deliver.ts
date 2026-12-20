import { eq } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { inspect } from "@plugins/packages/plugins/zod-introspect/core";
import {
  type EnqueueTx,
  enqueueMany,
  getAllRegisteredJobNames,
  type RegisteredJob,
  UNSAFE_getRegisteredJob,
} from "@plugins/infra/plugins/jobs/server";
import { db } from "@plugins/database/server";
import { reportServerError } from "@plugins/framework/plugins/server-core/core";
import { resolveEventFields } from "./event-field";
import { isOpenTransaction } from "./open-transaction";
import { ownsSchema } from "./process-role";
import { triggerTableRegistry } from "./registry";

/** One matched trigger row, and the event payload it matched. */
export const TriggerDeliverySchema = z.object({
  eventName: z.string(),
  triggerId: z.string().uuid(),
  jobName: z.string(),
  jobWith: z.record(z.string(), z.unknown()),
  eventPayload: z.record(z.string(), z.unknown()),
  oneShot: z.boolean(),
});
export type TriggerDelivery = z.infer<typeof TriggerDeliverySchema>;

/** A delivery whose target resolved and whose payloads parse — ready to enqueue. */
export interface ResolvedDelivery {
  kind: "deliver";
  delivery: TriggerDelivery;
  target: RegisteredJob;
  /** The trigger's `with`, its event fields resolved against the payload. */
  input: Record<string, unknown>;
  event: unknown;
}

/**
 * What delivery does with one matched trigger:
 * - `deliver` — enqueue its target.
 * - `skip` — nothing (declined by the target's `when`, drift, or a target the
 *   schema owner does not know, reported).
 * - `defer` — the target is not a job THIS process loaded, and this process
 *   does not own the schema (`process-role.ts`): hand it to the outbox, which
 *   the schema owner's queue runs with its whole registry.
 */
export type DeliveryResolution =
  | ResolvedDelivery
  | { kind: "skip" }
  | { kind: "defer"; delivery: TriggerDelivery };

const SKIP = { kind: "skip" } as const;

/**
 * Resolve one matched trigger to the job it delivers to, or to nothing.
 * Delivery never deletes a binding: whether a job is gone is judged only by
 * the schema owner's boot sweep (`sweepStaleTriggers`), the one place whose
 * registry is, by construction, the code the database now serves.
 *
 * A subscriber's problem never fails the emitter (a drifted subscriber must not
 * roll back a task status change):
 * - Unknown target, outside the schema owner (an `exec` child, often a
 *   partial start): the job may simply live outside this process's graph —
 *   deferred to the outbox.
 * - Unknown target in the schema owner: reported and skipped, the row kept.
 *   Either the binding is stale (a runtime row for a job removed since this
 *   boot's sweep, which the next boot's sweep removes) or the job is newer
 *   than this process (an old backend still draining while the new one,
 *   which synced the row, takes over) — and no process can tell the two apart
 *   from its own registry. Until 2026-12-20 delivery deleted the row from
 *   whatever process emitted, and an `exec` child deleted the static trigger
 *   of a job outside its closure (`conversations.judge-launch`).
 * - Contract drift (the stored `with` — its event fields resolved — or the
 *   event payload no longer parses against the target's schemas, or the
 *   payload lacks a field an `eventField` names): reported and skipped. Deterministic — the same
 *   payload never parses — so there is nothing to retry; the binding stays, the
 *   contract needs fixing.
 */
export function resolveDelivery(d: TriggerDelivery): DeliveryResolution {
  const target = UNSAFE_getRegisteredJob(d.jobName);
  if (!target) {
    // An empty registry is no graph at all — an emit before the register
    // phase, or from a process that booted none: say so rather than defer.
    if (getAllRegisteredJobNames().size === 0) {
      throw new Error(
        `[events] "${d.eventName}" emitted before any job was registered (trigger ${d.triggerId} → "${d.jobName}")`,
      );
    }
    if (!ownsSchema()) return { kind: "defer", delivery: d };
    const msg = `[events] trigger ${d.triggerId} names job "${d.jobName}", which this backend does not have (event "${d.eventName}"): skipped; the next boot's sweep removes it if the job is gone`;
    console.warn(msg);
    reportServerError({ message: msg, scope: d.jobName });
    return SKIP;
  }

  // `z.never()` means the target ignores events — deliver undefined. The
  // target's input schema is parsed by `enqueue()` itself; checked here first
  // so drift is reported instead of thrown into the emitter.
  let event: unknown = undefined;
  if (inspect(target.eventSchema).kind !== "never") {
    const parsedEvent = target.eventSchema.safeParse(d.eventPayload);
    if (!parsedEvent.success) {
      reportDrift(d, "event", parsedEvent.error.message);
      return SKIP;
    }
    event = parsedEvent.data;
    // The target's own say on which events it reacts to (`defineJob`'s
    // `when`): one it declines gets no queue row, so no run. Not drift — a
    // oneShot trigger declined stays armed for the event it is waiting for.
    // A `when` that throws is the subscriber's bug: reported and skipped like
    // drift, never thrown into (or rolling back) the emitter.
    if (target.when !== undefined && !jobTakes(d, target.when, event)) {
      return SKIP;
    }
  }
  const resolvedWith = resolveEventFields(d.jobWith, d.eventPayload);
  if (!resolvedWith.ok) {
    reportDrift(
      d,
      "input",
      `the payload has no ${resolvedWith.missing.map((f) => JSON.stringify(f)).join(", ")} for the trigger's eventField`,
    );
    return SKIP;
  }
  const parsedInput = target.inputSchema.safeParse(resolvedWith.input);
  if (!parsedInput.success) {
    reportDrift(d, "input", parsedInput.error.message);
    return SKIP;
  }
  return {
    kind: "deliver",
    delivery: d,
    target,
    input: resolvedWith.input,
    event,
  };
}

/**
 * Enqueue several resolved deliveries — one emit's inline fan-out — in ONE
 * queue write (`enqueueMany`: on the desktop one settle read and one
 * `add_jobs`, so one notification and one queue wake for all of them), on
 * `tx` when given. A oneShot trigger has served its purpose once its target
 * is durably enqueued (if the target later fails, its own row retries), so its
 * row is deleted with it.
 */
export async function enqueueDeliveries(
  resolved: readonly ResolvedDelivery[],
  tx?: EnqueueTx,
): Promise<void> {
  await enqueueMany(
    resolved.map((r) => ({
      job: r.target,
      input: r.input,
      opts: { _event: r.event },
    })),
    { tx },
  );
  for (const r of resolved) {
    if (r.delivery.oneShot) await deleteTriggerRow(tx ?? db, r.delivery);
  }
}

/**
 * Whether a target of an emit on `tx` must go through the outbox
 * (`events.dispatch`, enqueued after commit) instead of being enqueued inline.
 *
 * Only an OPEN TRANSACTION defers, and only a keyed or singleton target: its
 * enqueue upserts graphile's `job_key`, which holds that key's row lock until
 * the transaction ends — so two emitters touching the same key would serialize
 * behind each other, and two touching two keys in opposite orders would
 * deadlock, aborting a write that has nothing to do with the subscriber. A
 * `none` row is a plain insert, and locks nothing anyone shares.
 *
 * Whether `tx` is a transaction is read off the handle, never off the call: a
 * database handle (`db`, a test fixture's) autocommits every statement, so its
 * upsert's lock ends with the statement. (Until 2026-11 any `tx` deferred —
 * the page editor's post-commit emits passed `db`, so every page edit paid an
 * `events.dispatch` run for a lock nobody held.)
 */
export function defersToOutbox(
  target: RegisteredJob,
  tx: EnqueueTx | undefined,
): boolean {
  return isOpenTransaction(tx) && target.dedup !== "none";
}

/** A job's `when` on one event; one that throws is reported as drift and the
 * event declined — the subscriber's bug, never the emitter's failure. */
function jobTakes(
  d: TriggerDelivery,
  when: (event: unknown) => boolean,
  event: unknown,
): boolean {
  try {
    return when(event);
  } catch (err) {
    reportDrift(
      d,
      "event",
      `its job's \`when\` threw: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return false;
}

function reportDrift(
  d: TriggerDelivery,
  side: "event" | "input",
  detail: string,
): void {
  const msg = `[events] ${side} drift for job "${d.jobName}" (event "${d.eventName}", trigger ${d.triggerId}): ${detail}`;
  console.error(msg);
  reportServerError({ message: msg, scope: d.jobName });
}

async function deleteTriggerRow(
  exec: EnqueueTx,
  d: TriggerDelivery,
): Promise<void> {
  const table = triggerTableRegistry.get(d.eventName);
  if (!table) {
    throw new Error(
      `[events] unknown event "${d.eventName}" at delivery (trigger ${d.triggerId})`,
    );
  }
  await exec
    .delete(table)
    // biome-ignore lint/suspicious/noExplicitAny: dynamic id column access on untyped PgTable.
    .where(eq((table as any).id as AnyPgColumn, d.triggerId));
}
