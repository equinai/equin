import { and, eq, getTableColumns, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@plugins/database/server";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import {
  hasPhases,
  OP_PHASES,
  phasesOf,
  type OpPhaseId,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import { OP_KIND_IDS, type OpKind } from "@plugins/infra/plugins/worktree/core";
import { serveValue } from "@plugins/network/plugins/live/machine";
import {
  opRowToFoldState,
  OpKindSchema,
  type OpRow,
} from "../../core/internal/schemas";
import {
  USUAL_WINDOW_DAYS,
  usualDurations,
  type UsualDurations,
} from "../../core/internal/usual-durations";
import { onOpsClosed } from "../../server/internal/closed";
import type { OpStoreDb } from "../../server/internal/store";
import { _opLogOps } from "../../server/internal/tables";

/** One closed op's phases: how long it was in each it went through. */
interface MeasuredOp {
  kind: OpKind;
  phases: { id: OpPhaseId; ownMs: number }[];
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error("the median of no value");
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Rows carry their steps (a few KB each), so they are read a few at a time. */
const MEASURE_CHUNK = 200;

/**
 * The usual durations over what `database` holds, as of the day `today`
 * (`YYYY-MM-DD`).
 *
 * `measured` holds the ops already measured: a closed op never changes, so each
 * is read and measured once per process, and a recompute reads only the ops
 * that closed since. Ops that left the window are dropped from it.
 */
export async function loadUsualDurations(
  database: OpStoreDb,
  today: string,
  measured: Map<string, MeasuredOp>,
): Promise<UsualDurations> {
  const counted = and(
    gte(
      _opLogOps.requestedAt,
      // The day's edge in UTC: a few hours either way do not matter here.
      new Date(Date.parse(today) - USUAL_WINDOW_DAYS * 24 * 60 * 60_000),
    ),
    eq(_opLogOps.outcome, "success"),
    eq(_opLogOps.opportunistic, false),
  );

  const totals = await executeRows(database, {
    label: "op-store:usual-totals",
    row: z.object({ kind: OpKindSchema, totalMs: z.number() }),
    query: sql`
      SELECT ${_opLogOps.kind} AS kind,
             (percentile_cont(0.5) WITHIN GROUP (ORDER BY ${_opLogOps.totalMs}))::float8
               AS "totalMs"
        FROM ${_opLogOps}
       WHERE ${counted}
       GROUP BY ${_opLogOps.kind}`,
  });

  const phased = await database
    .select({ opId: _opLogOps.opId })
    .from(_opLogOps)
    .where(
      and(counted, inArray(_opLogOps.kind, OP_KIND_IDS.filter(hasPhases))),
    );
  const inWindow = new Set(phased.map((r) => r.opId));
  for (const opId of [...measured.keys()])
    if (!inWindow.has(opId)) measured.delete(opId);

  const missing = [...inWindow].filter((opId) => !measured.has(opId));
  for (let i = 0; i < missing.length; i += MEASURE_CHUNK) {
    const { updatedAt: _updatedAt, ...columns } = getTableColumns(_opLogOps);
    const rows = await database
      .select(columns)
      .from(_opLogOps)
      .where(inArray(_opLogOps.opId, missing.slice(i, i + MEASURE_CHUNK)));
    for (const row of rows) measured.set(row.opId, measure(row));
  }

  const samples = new Map<string, number[]>();
  const key = (kind: OpKind, phase: string) => `${kind}/${phase}`;
  for (const op of measured.values())
    for (const { id, ownMs } of op.phases) {
      const of = samples.get(key(op.kind, id));
      if (of) of.push(ownMs);
      else samples.set(key(op.kind, id), [ownMs]);
    }

  return {
    // In the kinds' declared order, so an unchanged answer is the same bytes.
    kinds: OP_KIND_IDS.flatMap((kind) => {
      const total = totals.find((t) => t.kind === kind);
      if (!total) return [];
      const phases = OP_PHASES[kind].flatMap(({ id }) => {
        const own = samples.get(key(kind, id));
        return own ? [{ id, ownMs: median(own) }] : [];
      });
      return [{ kind, totalMs: total.totalMs, phases }];
    }),
  };
}

function measure(row: OpRow): MeasuredOp {
  // Closed: neither the clock nor the machine's sleep moves its times.
  const phases = phasesOf(opRowToFoldState(row), 0, null);
  return {
    kind: row.kind,
    phases: phases
      .filter((p) => p.state === "done")
      .map(({ id, ownMs }) => ({ id, ownMs })),
  };
}

const measuredOps = new Map<string, MeasuredOp>();

export const usualDurationsServed = serveValue(usualDurations, {
  source: "external",
  changes: "notified",
  reads: {
    tables: [],
    reason: "nothing the feed should wake it for: see `notified`",
    notified: {
      relations: [_opLogOps],
      reason:
        "a running op writes its row at every step, and only a closed op counts here: the ingest pass that closed one says so (onOpsClosed)",
    },
  },
  loader: ({ today }) => loadUsualDurations(db, today, measuredOps),
  whileSubscribed: (_params, notify) => onOpsClosed(() => notify()),
  // A pass often closes ops in a burst, and one more sample hardly moves a median.
  throttleMs: 5_000,
});
