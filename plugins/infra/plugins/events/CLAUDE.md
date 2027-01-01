# events

## Dangling-binding reconciliation

A trigger binding is a **persisted DB row** (one per subscription, in the
event's `<event_name>_triggers` table), not in-memory state. So a binding can
outlive the code that created it — most dangerously when its target job is
deleted but the row survives. Every emission of that event then tries to
deliver to a job that cannot resolve; pre-fix those threw and
graphile retried each into a dead job (the `improve.apply-queue-top` ×589
retry storm). Two layers now keep that drift from accumulating, so a
stale binding can never re-accumulate dead jobs:

1. **Boot sweep** — `reconcileTriggers()` (in `onReady`) deletes, in one atomic
   `DELETE … RETURNING` over every table, every trigger row whose `jobName` is
   not in the live job registry, and reports what it removed. It runs after the
   register phase, so the registry is complete (an empty-registry guard prevents
   wiping valid triggers if ever called too early). Sent only when the boot's
   read (below) holds such a row, or a contribution names an unregistered job.
2. **No delete at delivery.** `resolveDelivery` (`deliver.ts`) never removes
   a row. A target the schema owner does not have is reported and skipped (the
   next boot's sweep removes the row if its job is gone); a target another
   process did not load is deferred to the outbox (below).

**Only the schema owner's boot judges a binding stale.** Whether a job name is
still a job is a question about the code the database now serves. Only the
owner's boot has that registry by construction (`SchemaRole` "owner": the
serving backend, a browser host, a test host — the sweep and the sync take its
`SchemaOwner`, which an `exec` child never holds). Delivery cannot judge it:
an `exec` child often starts only its job's closure, and an old backend still
draining during a restart lacks the jobs the new one just synced. So an
`exec` child (`internal/process-role.ts`) defers an unknown target into the
`events.dispatch` outbox row, which the owner's queue resolves against its
whole registry; a `dedup: "none"` target deferred this way is delivered at
least once. Until 2026-12-20 delivery deleted from whichever process emitted:
the `worktree.prepare` child emitting `conversations.launchMarked` deleted the
static trigger of `conversations.judge-launch` (outside its closure), and the
judge stopped until the next boot.

A trigger's `with` is the target's input; a field may instead name a field of
the event — `with: { pageId: eventField("pageId") }` (`internal/event-field.ts`,
stored as `{ "$eventField": "pageId" }` in `job_with`) — which delivery replaces
by the emitted payload's before parsing the input (a payload without it is
drift). That is how a per-subject job is one job for every caller (trigger,
backfill, button) and keys — and settles (`dedup: { key, settle }`, jobs) — on
its event's subject; with a constant `with` the subject reached it only through
`event`, which no key can see.

Static triggers are declared as `Trigger({ on, do, with })` contributions and
re-projected from code each boot by `reconcileTriggers()`: their rows
carry `declared = true`, and the sync owns every declared row (plus every row
of a declared job): it reads them and writes only the difference with the
contributions' rows (`planTriggerSync`, `internal/trigger-sync-plan.ts`: an
equal row is kept with its id, every other owned row deleted, a missing one
inserted, in one statement), so the declared rows are a pure projection of
code — renaming or removing a declared trigger's job cannot leave a stale
row — and a boot of unchanged code writes nothing. (Until 2026-11-10 it
deleted and re-inserted every declared row on every boot: the change feed's
triggers on every trigger table, and a recompute of every read over them, to
land the same rows under new ids; before the `declared` column it wiped only
the jobs still declared, so every such rename reached the sweep below as an
error, once per database.) The sweep is therefore only ever about a row a
runtime `trigger()` call made for a job that has since gone — a real leak. Trigger **tables** are real Drizzle tables
built inside `defineTriggerEvent`; deleting an event's source file makes
drizzle-kit generate a `DROP` migration on the next build, so orphaned trigger
tables can't linger either. Contract drift (target job exists but the stored `with` or the event
payload no longer parses against its schemas) is a genuine code-contract bug
and is deliberately **not** self-healed — the binding is still valid; the
contract just needs fixing, so deleting the trigger would be wrong. Delivery
reports it (`reportServerError`, scoped to the job) and skips that one target:
the failure is deterministic, so there is nothing to retry, and a drifted
subscriber must never fail — or roll back — the emitter.

**Every trigger table is asked in ONE statement** (`internal/trigger-tables.ts`:
`readTriggerTables`, `writeTriggerTables`, `deleteBindingsOf`), never in a loop
over `triggerTableRegistry`. The boot's sync and sweep share one read, so a boot
of unchanged code costs one round trip whatever the number of events. Until
2027-01 the sweep sent one `DELETE` per table in turn, on every boot: 41 waits
for an event loop busy with the restart replay, up to 9.9 s on main, with every
plugin that depends on events waiting behind it.

## Delivery: inline, plus one outbox row per transactional emit

`emit()` resolves each matched trigger (`resolveDelivery`: unknown target →
reported and skipped in the schema owner, the outbox anywhere else; drift →
report and skip) and enqueues its target — the target's
own queue row, run id and dedup key, built exactly as its `enqueue(with,
{ _event, tx })` builds it — right away when it can. Every target enqueued
right away goes in ONE queue write (`enqueueMany`, jobs): on the desktop one
settle read and one `add_jobs` for all of them, so one `jobs:insert`
notification, one queue-wake read and one worker nudge per runner, where one
`add_job` per target cost each of those once per target (a page edit's six
subscribers: ~6 settle reads, ~6 `add_job`s and ~9 queue-wake reads per emit,
measured with `page/editor`'s `e2e/edit-burst.ts`, 2026-12-02). The outbox's
run (below) enqueues its targets the same way.

- **No `tx`, or a `tx` that is a database** (`db`, a test fixture's — each
  statement autocommits): every target is enqueued inline, on that handle.
- **A `tx` that is an open transaction**: a `dedup: "none"` target is enqueued
  on it (a plain insert; it commits or rolls back with the emitter's writes). A
  keyed or singleton target is NOT — its `job_key` upsert would hold that key's
  row lock until the caller commits, serializing emitters on shared keys and
  deadlocking two that take two keys in opposite orders. Those go into ONE
  `events.dispatch` row per emission, inserted on the transaction (the outbox),
  whose run enqueues each of them after commit (`defersToOutbox`).

Which of the two a `tx` is, is read off the handle (`isOpenTransaction`: a
drizzle `PgTransaction`), never off whether the caller passed one — so a caller
threading its executor through cannot buy an outbox run it does not need. Until
2026-11 any `tx` deferred: the page editor's post-commit emits passed `db` (the
executor its write functions default to), so every page edit paid one
`events.dispatch` run carrying its six keyed subscribers, for a lock nobody
held (21 of the 36 job runs of a 20-keystroke edit burst).

So an event costs its targets' runs plus at most one dispatch run, and the
dispatch run only when the emit really is inside a transaction. Until 2026-11
emit enqueued an `events.dispatch` row per matched trigger whose only work was
the target's enqueue — every event-triggered run cost two queue rows, two runs
and their bookkeeping (`tasks.statusChanged` matches ~7 triggers: ~14 runs per
status change, `events.dispatch` 29% of all lifetime runs on main). The job
still accepts that per-trigger shape, to drain rows queued before the change.

## A job says which events it reacts to: `when`

`defineJob({ event, when })`: `when(event)` is asked by `resolveDelivery` on
the parsed event, before any queue row exists; `false` and the event reaches
no run of that job. A pure, synchronous check of the payload's own fields
(anything needing a read stays in `run`). An early `return` in `run` paid a
whole run's bookkeeping to do nothing: on main (2026-12-10) one
`conversation.statusChanged` fanned out into 15 runs and one
`tasks.statusChanged` into 9, most of them listeners that only act on `done`,
on a busy-line crossing or on a question, while 87% of conversation status
changes were working ↔ waiting. A declined oneShot trigger stays armed.

## Live reads

`eventTriggers` (`core/resources.ts`, key `event-triggers`) is a `liveValue` of
`TriggerRow[]` — every binding across every event, newest first, read whole by
Debug → Queue's Triggers tab (`useLive(eventTriggers)`). It is a value, not a
`liveCollection`, because its rows are a union over one `<event>_triggers` table
per event plus the computed `dangling` flag (target job not in the registry),
which a single-table collection cannot bind. Served by
`serveValue(eventTriggers, { source: "db" })` (its schema a `wholeList` with
the reason): the
loader's read-set is every trigger table, so any binding write pushes the whole
list. The `GET /api/events/triggers` endpoint serves the same rows wrapped as
`{ rows }` (`TriggersPayloadSchema`).

`eventEmissions` (`core/resources.ts`, key `event-emissions`) is a
`liveCollection` over the `event_emissions` ring: newest first, 200 rows by
default, grown up to `EMISSIONS_CAP` (1000, core) — the same constant every
emit() prunes the ring to, so a fully grown window is the whole ring. `eventEmissionsServed` serves it with
`serveCollection(eventEmissions, { from: _event_emissions })`; the row is the
entity (`EmissionRow`), bound by name. Debug → Queue's Events tab reads
`useLive(eventEmissions)` and grows the window at the scroll end. An emit's
insert and the ring's inline prune reach it through the change feed. The
`GET /api/events/emissions` endpoint serves rows wrapped as `{ rows }`
(`EmissionsPayloadSchema`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Event→job bindings layered on @plugins/jobs. Plugins declare events with typed filter columns via defineTriggerEvent, subscribers bind jobs via trigger(). Contributes a BackgroundTriggerSource so the Background activity catalog names the events that start each job.
- Load-bearing: yes
- Server:
  - Contributes:
    - `resource.declare` "event-emissions"
    - `resource.declare` "event-emissions:groups"
    - `resource.declare` "event-emissions:rows"
    - `resource.declare` "event-triggers"
    - `background.trigger-source` "job"
  - Uses: 22 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `infra/jobs` ×7
    - `database` ×5
    - `infra/entities` ×3
    - `infra/endpoints` ×2
    - `network/live` ×2
    - `database/sql-column.parsedJson`
    - `database/sql-projection.parsed`
    - `infra/background/catalog.BackgroundTriggerSource`
  - DB schema:
    - `plugins/infra/plugins/events/server/internal/event.ts`
    - `plugins/infra/plugins/events/server/internal/tables.ts`
    - `plugins/infra/plugins/events/server/internal/trigger-tables.ts`
  - Exports (types):
    - `DefineTriggerEventSpec`
    - `EmitTx`
    - `EventField`
    - `EventHandle`
    - `EventSource`
    - `FilterSlot`
    - `TriggerSpec`
    - `TriggerWith`
    - `UnsafeTriggerByNameSpec`
  - Exports (values):
    - `_event_emissions`
    - `defineTriggerEvent`
    - `deleteTrigger`
    - `deleteTriggersFor`
    - `eventField`
    - `trigger`
    - `Trigger`
    - `triggerTableRegistry`
    - `UNSAFE_triggerByName`
  - Register:
    - `defineJob('events.dispatch')`
    - `UNSAFE_installDurableHooks()`
  - Resources:
    - `event-emissions` (keyed, window)
    - `event-emissions:groups` (push)
    - `event-emissions:rows` (keyed, point)
    - `event-triggers` (push, whole: every binding across every event's own <event>_triggers table — the code's static Trigger() bindings plus one oneShot row per pending ctx.waitFor (a never-fired one lingers) — with the computed `dangling` flag: a union over N tables, which a single-table liveCollection cannot bind, whole: the payload one binding hands its job — a few named params, whole: one filter per typed column the event declares — a handful)
  - Routes:
    - `GET /api/events/emissions`
    - `GET /api/events/triggers`
    - `DELETE /api/events/triggers/:id`
    - `PATCH /api/events/triggers/:id`
- Core:
  - Uses:
    - `fields.FieldsRecord`
    - `fields.fieldsToZodObject`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `fields/text/config.enumTextField`
    - `fields/text/config.textField`
    - `fields/uuid/config.uuidField`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
    - `network/live.liveCollection`
    - `network/live.LiveRowsCollection`
    - `network/live.liveValue`
    - `packages/list-bound.wholeList`
    - `packages/list-bound.wholeRecord`
  - Exports (types):
    - `EmissionListRow`
    - `EmissionMatch`
    - `EmissionRow`
    - `EmissionsPayload`
    - `PatchTriggerBody`
    - `TriggerRow`
    - `TriggersPayload`
  - Exports (values):
    - `deleteTriggerEndpoint`
    - `EmissionMatchSchema`
    - `EmissionRowSchema`
    - `EMISSIONS_CAP`
    - `EmissionsPayloadSchema`
    - `eventEmissionFields`
    - `eventEmissions`
    - `eventEmissionsEntityRef`
    - `eventTriggers`
    - `listEmissions`
    - `listTriggers`
    - `patchTriggerBodySchema`
    - `patchTriggerEndpoint`
    - `TriggerRowSchema`
    - `TriggersPayloadSchema`
- Cross-plugin:
  - Imported by: 58 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `conversations` ×17
    - `tasks` ×14
    - `apps` ×12
    - `infra` ×5
    - `page` ×4
    - `debug` ×3
    - `auth` ×2
    - `wish`
- Exemptions:
  - Exempts itself from:
    - `ids:pk-declared` — `server/internal/tables.ts` (debt)
    - `investigate:failures-registered` — `core/resources.ts` (sanctioned)
- Test helpers:
  - Server: `@plugins/infra/plugins/events/server/testing`
    - `detachStoredTriggers` — Delete, on `tx`, every stored trigger row of every event this process has defined — so an emit on `tx` matches no subscriber.

<!-- AUTOGENERATED:END -->
