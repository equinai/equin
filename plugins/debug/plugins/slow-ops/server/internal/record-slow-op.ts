import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import { db } from "@plugins/database/server";
import type { ProducerExecutor } from "@plugins/network/plugins/live/plugins/change-feed/server";
import {
  runInBackgroundLane,
  runWithoutProfiling,
} from "@plugins/infra/plugins/runtime-profiler/core";
import {
  recordReport,
  recordReportIncident,
} from "@plugins/reports/plugins/engine/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import {
  getContentionSnapshot,
  type ContentionSnapshot,
} from "@plugins/infra/plugins/host/plugins/contention/server";
import {
  createShedBuffer,
  type ShedSummary,
} from "@plugins/infra/plugins/host/plugins/duress/plugins/shed/server";
import {
  awakeSpanStart,
  darkWakeDuring,
  sleptDuring,
} from "@plugins/infra/plugins/host/plugins/machine-sleep/server";
import type { SlowOpMarker } from "../../core";
import { attend, type UnattendedClock } from "./attend";
import { foldSlowOpBatch, type FoldedBatch, type FoldItem } from "./fold-batch";
import { isBackgroundInput, type RecordSlowOpInput } from "./input";
import { buildCallerUpsert, buildOpUpsert } from "./merge-sql";
import { incidentsFor } from "./report-groups";
import { ownSplitLabel } from "./time-label";
import { findingsBook, holdFinding, judge, type Finding } from "./evidence";
import { slowOpCallersProducer, slowOpsProducer } from "./producer";

export type { RecordSlowOpInput } from "./input";

// This machine's sleeps and dark wakes, as this process saw them.
const machineUnattended: UnattendedClock = {
  sleptDuring,
  darkWakeDuring,
  awakeSpanStart,
};

/**
 * An input judged on attended time (`attend` over this machine's clock), for a
 * producer that judges before it captures evidence: an op that was only slow
 * while nobody could wait on it — asleep, in a dark wake — then captures no
 * trace and claims nothing. Its result is `attended`, so the funnel takes
 * nothing off twice.
 */
export function attendInput(input: RecordSlowOpInput): RecordSlowOpInput {
  return attend(input, machineUnattended);
}

// A slim overlay marker per recorded slow op, dual-written to a durable log
// channel. Mirrors the health sampler's `defineLogSink({ id: "health" })` — each
// worktree backend writes to its own logs/slow-op-markers.jsonl, read from disk by
// the health-monitor endpoint to draw spike lines on the charts. Uncapped (one
// line per slow op), unlike the 10-entry DB recentSamples ring.
const markerChannel = defineLogSink({
  id: "slow-op-markers",
  description:
    "PERF sink: one marker line per recorded slow op, read from disk to draw spike lines on the Debug → Health charts.",
});

function shedSummaryMessage(s: ShedSummary): string {
  const shed = Object.values(s.byCascade).reduce((a, c) => a + c.shed, 0);
  const dropped = Object.values(s.byCascade).reduce((a, c) => a + c.dropped, 0);
  return (
    `duress episode cleared: ${s.kind} buffer shed ${shed} + dropped ${dropped} ` +
    `across ${Object.keys(s.byCascade).length} cascade keys ` +
    `(${s.replayed} replayed, ${s.replayErrors} replay errors)`
  );
}

// Duress shed gate for the slow-op durable path (Phase C2). During a host
// duress episode, past the first-N-per-cascade grant the FULL input is
// buffered and the funnel below is skipped; after the episode clears, replay
// re-drives recordSlowOp per item — the aggregate upsert's onConflictDoUpdate
// merge is order-insensitive, so counts / totals / maxMs stay truthful
// post-flush. Each buffered item carries the `occurredAt`
// stamped before admit, so replayed recentSamples / marker lines / lastSeenAt
// land at their true in-freeze instants, not the flush time — and the
// newest-occurrence guards in the upsert keep an out-of-order replay from
// clobbering fresher last-* attribution.
const slowOpShed = createShedBuffer<RecordSlowOpInput>({
  kind: "slow-ops",
  // The upsert key: the same axis the durable aggregate dedupes on.
  cascadeKeyOf: (i) => `${i.operationKind}:${i.operation}`,
  replay: async (items) => {
    for (const item of items) await recordSlowOp(item);
  },
  // File the post-episode accounting through the reports funnel. The
  // `duress-shed` kind is registered by debug/duress-shed and marks itself
  // duressExempt, so this summary can never itself be shed.
  onFlushSummary: (s) => {
    void recordReport({
      kind: "duress-shed",
      source: "server-duress-shed",
      message: shedSummaryMessage(s),
      data: { ...s },
    });
  },
});

// THE single ingest funnel for every slow-op signal — the server span hook and
// the client endpoint both collapse here. Upserts the deduped aggregate by
// (operationKind, operation, worktree) and its caller row, and
// fires the per-operation report (fire-and-forget so a slow report path never
// blocks recording). Failures propagate loudly.
//
// A single signal is a batch of one: the server-span path and the client
// beacon stay ONE funnel, with one code path between them.
export async function recordSlowOp(input: RecordSlowOpInput): Promise<void> {
  await recordSlowOpBatch([input]);
}

// The batch form. The client beacon arrives as a batch (one boot wave can
// re-settle hundreds of resources at once), and opening a Postgres transaction
// per item was the other half of the amplification the batching exists to stop
// — 210 commits during a stall, against the backend that IS the stall. One
// contention snapshot and ONE upsert per table cover the whole batch.
//
// One rule filters here — an input whose OWN time is under its bar is dropped
// (see "Own time" in CLAUDE.md). Every other input that clears the shed gate is
// upserted, markered, and reported exactly as it would have been alone.
export async function recordSlowOpBatch(
  inputs: RecordSlowOpInput[],
): Promise<void> {
  // Stamp + shed-gate PER ITEM, and before anything else. Both halves are
  // per-item by construction:
  //
  // - the stamp is the trip instant, taken BEFORE the shed gate so a buffered
  //   item carries its true time through the buffer and replay writes in-freeze
  //   instants, not the flush time. Replay re-passes the same object, so the
  //   stamp survives the buffer and the ??= is a no-op on the replay pass;
  // - the shed gate counts first-N per cascade key, so batching the admission
  //   decision would change which items survive a duress episode.
  //
  // The gate applies to the durable-write funnel ONLY. The coherent-instant
  // trace for the same trip is captured by the CALLERS (install-slow-span /
  // handle-client-slow-op) BEFORE this call — evidence-first — and carries its
  // own independent shed gate inside captureTrace, so first-N traces still land
  // even when this row write is shed (and vice versa).
  const admitted: FoldItem[] = [];
  for (const given of inputs) {
    // THE own-time rule, once for every producer: an op whose own time is
    // under its bar was not slow itself, however long it took on the wall —
    // judged on attended time (`attend`: machine sleep and dark wakes off).
    const input = attendInput(given);
    if (input.ownMs < input.thresholdMs) continue;
    const occurredAt = (input.occurredAt ??= new Date());
    if (!slowOpShed.admit(input).persist) continue;
    admitted.push({ input, occurredAt });
  }
  if (admitted.length === 0) return;

  // Wrapped in runWithoutProfiling: the slow_ops upserts are themselves `db`
  // spans that would otherwise re-feed the slow-op recorder (self-amplifying
  // loop). The suppression ALS propagates through every awaited query inside
  // the callback. The snapshot is hoisted out of the suppression callback so
  // the dual-write markers below can reuse the same captured box state.
  // Assigned inside the scope (the await must stay there); non-null after the
  // callback resolves.
  //
  // Wrapped OUTSIDE that in runInBackgroundLane: without the declaration this
  // write inherits the origin of whatever tripped it, so a slow op recorded
  // inside a `sub` load would ride the interactive lane and compete for the
  // reserved connections with the very human it is measuring. Suppression
  // ("don't record") and the lane ("isn't human-blocking") are separate axes;
  // both apply here. See
  // research/2026-07-09-global-interactive-lane-origin-based-db-gating.md.
  let snapshot!: ContentionSnapshot;
  await runInBackgroundLane(() =>
    runWithoutProfiling(async () => {
      // Capture the box state at the instant this batch tripped. Cached (≤1s) so a
      // storm of slow ops collapses onto one read; inside runWithoutProfiling so
      // its own pg query never re-feeds this recorder. The await MUST stay inside
      // the suppression scope (same reason as the writes below).
      snapshot = await getContentionSnapshot();

      // The awaits MUST run inside the suppression scope. A bare `() => db…`
      // returns the lazy query unexecuted, so its execution (and the acquire +
      // query spans the pool wrapper records) would run after the ALS scope exits
      // — defeating suppression and re-opening the self-feedback loop. The same
      // hazard applies to the enclosing lane scope: an escaped await would take
      // its pool connection outside the background declaration.
      await writeSlowOpRows(
        foldSlowOpBatch(admitted, snapshot, runtimeNamespace()),
      );
    }),
  );

  for (const { input, occurredAt } of admitted) {
    // Dual-write a slim marker for the health-monitor overlay (one line per
    // recorded slow op). The snapshot was captured inside the suppression scope
    // above; reuse it so the marker shares the box state the aggregate recorded.
    markerChannel.publish(
      JSON.stringify({
        atTime: occurredAt,
        durationMs: input.durationMs,
        operationKind: input.operationKind,
        operation: input.operation,
        loadAvg1: snapshot.loadAvg1,
        cpuCount: snapshot.cpuCount,
      } satisfies SlowOpMarker),
    );
  }

  // Fire-and-forget the reports. Background lane: nobody waits on a report
  // (recordReport declares the same for its own writes).
  void runInBackgroundLane(() => reportBatch(admitted));
}

/** A per-op item as a finding (./findings.ts): its wall window ends where it was recorded. */
function findingOf(input: RecordSlowOpInput, occurredAt: Date): Finding {
  const endMs = occurredAt.getTime();
  return {
    source: "slow-op",
    seenBy:
      input.source === "client-slow-op"
        ? {
            by: "tab",
            ...(input.during !== undefined && { during: input.during }),
          }
        : {
            by: "server",
            ...(isBackgroundInput(input) && { background: true as const }),
          },
    key: `${input.operationKind} ${input.operation}`,
    what:
      `${input.operationKind} ${input.operation} ` +
      `${Math.round(input.ownMs)}ms` +
      (input.ownSplit ? ` own = ${ownSplitLabel(input.ownSplit)}` : "") +
      (Math.round(input.ownMs) !== Math.round(input.durationMs)
        ? input.ownSplit
          ? `, of ${Math.round(input.durationMs)}ms`
          : ` ${input.latency === true ? "latency" : "own"} of ${Math.round(input.durationMs)}ms`
        : "") +
      ` (threshold ${input.thresholdMs}ms)`,
    ms: input.ownMs,
    ...(input.ownSplit && { ownSplit: input.ownSplit }),
    startMs: endMs - input.durationMs,
    endMs,
    ...(input.waitKind === "queue" && { queued: true as const }),
  };
}

/**
 * A batch's reports. Each per-op item is first judged (./findings.ts): one
 * seen while a person waited end to end — its tab's page load or recovery
 * (`during`), or this process's restart replay — files nothing and is held as
 * that wait's evidence. The rest file as before: one report per op,
 * fingerprinted on (operationKind, operation), a batch's ops of one kind one
 * incident (`incidentsFor`) that rings the bell once. An end-to-end item
 * (`measures`) files its own report carrying the evidence held for its wait,
 * restated as later findings join it.
 */
async function reportBatch(admitted: readonly FoldItem[]): Promise<void> {
  const endToEnd: FoldItem[] = [];
  const judged: { item: FoldItem; finding: Finding }[] = [];
  const ownKind: RecordSlowOpInput[] = [];
  for (const a of admitted) {
    if (a.input.measures !== undefined) endToEnd.push(a);
    // Its own kind files the alert (`reportedBy`): not a per-op finding.
    else if (a.input.reportedBy !== undefined) ownKind.push(a.input);
    else judged.push({ item: a, finding: findingOf(a.input, a.occurredAt) });
  }
  // A tab's items during its wait first, synchronously known: the end-to-end
  // report of the same batch must already see them.
  const rest: typeof judged = [];
  for (const j of judged) {
    if (j.item.input.during !== undefined)
      holdFinding(j.finding, { kind: "evidence", via: "tab" });
    else rest.push(j);
  }
  // Each report its own background write: one that throws (a payload the
  // kind refuses) rejects loudly on its own and costs no other report.
  for (const a of endToEnd) void runInBackgroundLane(() => fileEndToEnd(a));

  // The server's own findings wait on its restart replay while it is unsettled.
  const verdicts = await Promise.all(rest.map((j) => judge(j.finding)));
  const standalone: { input: RecordSlowOpInput; finding: Finding }[] = [];
  rest.forEach((j, i) => {
    const verdict = verdicts[i]!;
    if (verdict.kind === "evidence") holdFinding(j.finding, verdict);
    else standalone.push({ input: j.item.input, finding: j.finding });
  });
  for (const incident of incidentsFor([
    ...ownKind,
    ...standalone.map((x) => x.input),
  ]))
    void runInBackgroundLane(() => fileIncident(incident, standalone));
}

/** File one incident and note each standalone finding with the report it filed. */
async function fileIncident(
  incident: ReturnType<typeof incidentsFor>[number],
  standalone: readonly { input: RecordSlowOpInput; finding: Finding }[],
): Promise<void> {
  const results = await recordReportIncident(
    incident.map((report) => ({ kind: "slow-op", ...report })),
  );
  // Each standalone finding noted with the report it filed, as a later
  // end-to-end report's "inside its window" evidence.
  incident.forEach((report, i) => {
    const r = results[i];
    const reportId = r?.outcome === "recorded" ? r.reportId : undefined;
    for (const x of standalone)
      if (
        x.input.operationKind === report.data.operationKind &&
        x.input.operation === report.data.operation
      )
        findingsBook.note(x.finding, { kind: "standalone" }, reportId);
  });
}

/** File one end-to-end item with the evidence held for its wait, and keep it open for more. */
async function fileEndToEnd(a: FoldItem): Promise<void> {
  const m = a.input.measures!;
  const report = incidentsFor([a.input])[0]?.[0];
  if (report === undefined) return;
  const occurredAt = a.occurredAt.getTime();
  const findings = findingsBook.evidenceFor(m.waitId, m.startedAt, occurredAt);
  const data = {
    ...report.data,
    startedAtMs: m.startedAt,
    ...(findings.total > 0 && { findings }),
  };
  const result = await recordReport({
    kind: "slow-op",
    ...report,
    data,
    occurredAt,
  });
  if (result.outcome === "recorded")
    findingsBook.open({
      reportId: result.reportId,
      occurredAt,
      message: report.message,
      data,
      waitId: m.waitId,
      startedAt: m.startedAt,
    });
}

// The durable write of a folded batch: ONE upsert per table, each through its
// change producer (which routes the ids it returned to live readers, coalesced
// to one flush per 2 s — see ./producer). Every list merge runs in SQL against
// the row ON CONFLICT locked (merge-sql.ts), so no JS runs under a lock and a
// batch is two autocommit statements however many items it holds — never a
// transaction per item (the 2026-09-02 amplification). The two statements are
// not atomic together: between them a reader can see an op's counters one
// batch ahead of its callers. Executor-parametrized so the DB-backed suite
// drives the SQL merges against a throwaway Postgres.
export async function writeSlowOpRows(
  batch: FoldedBatch,
  executor: ProducerExecutor = db,
): Promise<void> {
  if (batch.ops.length > 0) {
    await slowOpsProducer.mutate(
      executor,
      (q, t) => buildOpUpsert(q, t, batch.ops),
      { latency: "background" },
    );
  }
  if (batch.callers.length > 0) {
    await slowOpCallersProducer.mutate(
      executor,
      (q, t) => buildCallerUpsert(q, t, batch.callers),
      { latency: "background" },
    );
  }
}
