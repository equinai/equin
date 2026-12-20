import type { SchemaRole } from "@plugins/framework/plugins/server-core/core";

// ── Whether this process may resolve every trigger itself ────────────────────
//
// A trigger row names its target job by name. Only the process that owns its
// database's schema (`SchemaRole` "owner" — the serving backend, a browser
// host, a test host) runs the job queue, so only it can run any job a binding
// names. An `exec` child is a verifier: it often starts only its job's closure
// (a partial start), so a job missing from its registry says nothing about the
// binding. Its delivery hands such a target to the outbox (`events.dispatch`),
// which the owner's queue resolves (`deliver.ts`).
//
// No process deletes a binding at delivery: whether a job is gone is judged by
// the owner's boot sweep alone (`sweepStaleTriggers`, which takes the
// `SchemaOwner` an `exec` child never holds). Until 2026-12-20 delivery
// deleted a row whose job its own registry lacked: the `worktree.prepare` child
// emitting `conversations.launchMarked` deleted the static trigger of
// `conversations.judge-launch`, a job outside its closure, and every later
// emission matched nothing until the next boot re-synced it.

let owner = false;

/** Note whether this process owns the schema. The events plugin's
 * `onReadyBlocking` only. */
export function noteSchemaRole(schema: SchemaRole): void {
  if (schema.kind === "owner") owner = true;
}

/** Whether this process owns its database's schema — false in an `exec`
 * child, and before the events plugin's `onReadyBlocking`. */
export function ownsSchema(): boolean {
  return owner;
}
