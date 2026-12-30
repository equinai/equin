import { and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, writeAtomically } from "@plugins/database/server";
import {
  defineServerContribution,
  reportServer,
  type ServerReport,
} from "@plugins/framework/plugins/server-core/core";
import { HttpError, implement } from "@plugins/infra/plugins/endpoints/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { awakeTimeoutSignal } from "@plugins/packages/plugins/deadline/core";
import { ReportKind, type ReportRow } from "@plugins/reports/server";
import {
  meterLevel,
  periodKey,
  READER_FAILURES,
  ReaderResultSchema,
  refreshMeter,
  setLiveMeterHeld,
  type LiveMeterDecl,
  type MeterDecl,
  type MeterKind,
  type Reading,
  type ReaderResult,
  type ReadResult,
} from "../../core";
import {
  UnreachableError,
  unreachableFailure,
} from "@plugins/packages/plugins/unreachable/core";
import { loadMeters } from "./served";
import { ExternalService, type MeteredEntry } from "./service";
import { _billingNotHeld, _billingReadings } from "./tables";

// ── Readers ──────────────────────────────────────────────────────────────────

/** What a read runs with: the clock it reads at, and the bound it must finish in. */
export interface ReadContext {
  now: Date;
  signal: AbortSignal;
}

/** The ids of a meter set's live meters — what a reader may read. */
export type LiveMeterId<M> = {
  [K in keyof M & string]: M[K] extends { source: "live" } ? K : never;
}[keyof M & string];

/**
 * The reader of one live meter, contributed by the plugin holding the
 * credential (`BillingReader(defineBillingReader(service, "balance", read))`).
 * Behaviour, so a list of its own beside the data catalogue.
 */
export interface BillingReaderEntry {
  /** `<service>.<meter>`. */
  readonly meter: string;
  readonly kind: MeterKind;
  readonly read: (ctx: ReadContext) => Promise<ReaderResult>;
}

export const BillingReader = defineServerContribution<BillingReaderEntry>(
  "billing-readers",
  { docLabel: (r) => r.meter },
);

/**
 * The reader of `service`'s live meter `meter` (typed against its live meter
 * ids). `read` answers a reading of the meter's kind, or why it has none
 * (`no-credential`, `refused`, `unparseable`) — never a zero for a failure.
 * A reading of another kind is a loud error, never stored.
 */
export function defineBillingReader<
  M extends Readonly<Record<string, MeterDecl>>,
>(
  service: { readonly entry: MeteredEntry<M> },
  meter: LiveMeterId<M>,
  read: (ctx: ReadContext) => Promise<ReaderResult>,
): BillingReaderEntry {
  const { id, meters } = service.entry;
  const decl: MeterDecl | undefined = meters[meter];
  // The id's type admits live meters only; a cast past it lands here.
  if (decl === undefined || decl.source !== "live")
    throw new Error(`[billing] ${id}.${meter} is not a live meter`);
  const kind = decl.kind;
  // A balance is judged against its declared floor, in the floor's currency.
  const floorCurrency = decl.kind === "balance" ? decl.lowBelow.currency : null;
  return {
    meter: `${id}.${meter}`,
    kind,
    read: async (ctx) => {
      const result = ReaderResultSchema.parse(await read(ctx));
      if (result.ok && result.reading.kind !== kind)
        throw new Error(
          `[billing] ${id}.${meter} is a ${kind} meter; its reader read a ${result.reading.kind}`,
        );
      // Refused here, before it is stored: a stored reading every page
      // computes a level for could never be judged.
      if (
        result.ok &&
        result.reading.kind === "balance" &&
        result.reading.left.currency !== floorCurrency
      )
        throw new Error(
          `[billing] ${id}.${meter} declares a ${floorCurrency} floor; its reader read a ${result.reading.left.currency} balance`,
        );
      return result;
    },
  };
}

// ── Reading one meter ────────────────────────────────────────────────────────

/** A provider's answer is a network call: a bound on someone we don't control. */
const READ_BUDGET_MS = 60_000;

/** How long a meter's daily reads are kept. */
const READINGS_KEPT_DAYS = 366;

const DAY_MS = 24 * 3600 * 1000;

/**
 * Store one read of `meter`, keeping per UTC day its newest read and its
 * newest read that gave a reading (what a later failure still shows as the
 * last reading): a reading drops the day's earlier reads, a failure only the
 * day's earlier failures. Anything past a year goes.
 */
export async function storeReading(
  meter: string,
  result: ReadResult,
  at: Date,
): Promise<void> {
  const dayStart = new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
  const sameDayEarlier = and(
    gte(_billingReadings.readAt, dayStart),
    // Strictly earlier: the insert's own key is never in the delete.
    lt(_billingReadings.readAt, at),
  );
  await writeAtomically(db, [
    db
      .delete(_billingReadings)
      .where(
        and(
          eq(_billingReadings.meter, meter),
          or(
            result.ok
              ? sameDayEarlier
              : and(
                  sameDayEarlier,
                  sql`(${_billingReadings.result}->>'ok')::boolean = false`,
                ),
            lt(
              _billingReadings.readAt,
              new Date(at.getTime() - READINGS_KEPT_DAYS * DAY_MS),
            ),
          ),
        ),
      ),
    db.insert(_billingReadings).values({ meter, result, readAt: at }),
  ]);
}

/** What the reports of `meter` call it, its declaration and its billing page, from the catalogue. */
function describeMeter(meter: string): {
  label: string;
  decl: LiveMeterDecl;
  consoleUrl: string | null;
} {
  const dot = meter.indexOf(".");
  const service = ExternalService.getContributions().find(
    (s) => s.id === meter.slice(0, dot),
  );
  const decl =
    service === undefined ? undefined : service.meters[meter.slice(dot + 1)];
  if (service === undefined || decl === undefined)
    throw new Error(`[billing] ${meter} is not a declared meter`);
  if (decl.source !== "live")
    throw new Error(`[billing] ${meter} is ${decl.source}, not a live meter`);
  return { label: decl.label, decl, consoleUrl: service.consoleUrl };
}

/** Whether the user marked `meter` as one they do not use. */
async function isMarkedNotHeld(meter: string): Promise<boolean> {
  const marks = await db
    .select({ meter: _billingNotHeld.meter })
    .from(_billingNotHeld)
    .where(eq(_billingNotHeld.meter, meter));
  return marks.length > 0;
}

/** The newest read of `meter` that gave a reading, or `null`. */
async function lastReadingOf(meter: string): Promise<Reading | null> {
  const [row] = await db
    .select({ result: _billingReadings.result })
    .from(_billingReadings)
    .where(
      and(
        eq(_billingReadings.meter, meter),
        sql`(${_billingReadings.result}->>'ok')::boolean = true`,
      ),
    )
    .orderBy(desc(_billingReadings.readAt))
    .limit(1);
  return row !== undefined && row.result.ok ? row.result.reading : null;
}

/**
 * One read: the reader's answer, or `unreachable` when it threw an
 * `UnreachableError` (through a service client: `ServiceUnreachable`, which
 * the client already told the internet monitor about) — the meter's state
 * while the provider cannot be reached, which the health row reads as
 * caused by the internet. Anything else it throws is thrown: the job retries.
 */
async function readOnce(
  reader: BillingReaderEntry,
  now: Date,
): Promise<ReadResult> {
  try {
    return await reader.read({
      now,
      signal: awakeTimeoutSignal(READ_BUDGET_MS),
    });
  } catch (err) {
    if (!(err instanceof UnreachableError)) throw err;
    return {
      ok: false,
      reason: "unreachable",
      detail: err.message,
      dial: unreachableFailure(err),
    };
  }
}

/**
 * Read `meter` with its reader, store what it answered, and file its
 * reports. A meter the user marked unused since this read was queued is not
 * read: they said it is not theirs.
 */
async function readMeter(meter: string): Promise<void> {
  const reader = BillingReader.getContributions().find(
    (r) => r.meter === meter,
  );
  if (reader === undefined)
    throw new Error(`[billing] no BillingReader reads ${meter} on this host`);
  if (await isMarkedNotHeld(meter)) return;
  const previous = await lastReadingOf(meter);
  const now = new Date();
  const result = await readOnce(reader, now);
  await storeReading(meter, result, now);
  const { decl, consoleUrl } = describeMeter(meter);
  for (const report of liveReports(meter, decl, consoleUrl, result, {
    now,
    previous,
  }))
    reportServer(report);
}

/**
 * Reads one live meter (enqueued by `billing.refresh` when it is due, or by
 * Refresh now): one job per meter, so a provider that fails fails alone.
 */
export const billingReadMeterJob = defineJob({
  name: "billing.read-meter",
  description:
    "Asks a provider for one live billing meter (a balance, a usage, a cost) and stores what it answered — a reading, or why there was none.",
  hold: "seconds",
  input: z.object({ meter: z.string().min(1) }),
  event: z.never(),
  dedup: { key: (input) => input.meter },
  run: async ({ input }) => {
    await readMeter(input.meter);
  },
});

/**
 * The live meters due a read at `now`: never read, or read `everyMinutes`
 * ago — except one the user said they do not use.
 */
export function dueMeters(
  meters: readonly {
    id: string;
    meter: MeterDecl;
    notHeldSince: string | null;
    live: {
      latest: { at: string; result: { ok: boolean; reason?: string } };
    } | null;
  }[],
  now: Date,
): string[] {
  // The hourly job lands a little after the hour: a meter read every hour
  // must not slip to every two.
  const slackMs = 5 * 60 * 1000;
  return meters.flatMap((m) => {
    if (m.meter.source !== "live" || m.notHeldSince !== null) return [];
    const decl: LiveMeterDecl = m.meter;
    if (m.live === null) return [m.id];
    // A read that never reached its provider is asked again at the next
    // beat, not a cadence later: the provider may be back in a minute, and
    // the meter must not read failed for hours (a backend restart also
    // forgets the outage that explained it).
    const { result } = m.live.latest;
    if (!result.ok && result.reason === "unreachable") return [m.id];
    const age = now.getTime() - Date.parse(m.live.latest.at);
    return age + slackMs >= decl.everyMinutes * 60 * 1000 ? [m.id] : [];
  });
}

/**
 * Hourly: queues a read of every live meter that is due. No change signal
 * upstream — providers have no usage or balance webhooks — so a schedule.
 */
export const billingRefreshJob = defineJob({
  name: "billing.refresh",
  description:
    "Queues a read of every live billing meter that is due (providers have no usage webhooks, so an hourly beat).",
  hold: "instant",
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  schedule: { cron: "7 * * * *" },
  run: async () => {
    const readers = new Set(
      BillingReader.getContributions().map((r) => r.meter),
    );
    const due = dueMeters(await loadMeters(), new Date());
    const unread = due.filter((m) => !readers.has(m));
    for (const meter of due)
      if (readers.has(meter)) await billingReadMeterJob.enqueue({ meter });
    if (unread.length > 0)
      throw new Error(
        `[billing] live meters with no BillingReader on this host: ${unread.join(", ")} — contribute BillingReader(defineBillingReader(<service>, <meter>, read)) from the plugin declaring them`,
      );
  },
});

/** Refresh now: queue a read of one live meter. */
export const handleRefreshMeter = implement(refreshMeter, async ({ body }) => {
  const row = (await loadMeters()).find((m) => m.id === body.meter);
  if (row === undefined) throw new HttpError(404, `No meter ${body.meter}`);
  if (row.meter.source !== "live")
    throw new HttpError(
      400,
      `${body.meter} is ${row.meter.source}: only a live meter is read`,
    );
  if (row.notHeldSince !== null)
    throw new HttpError(
      409,
      `${body.meter} is marked as not used: say you use it before reading it`,
    );
  if (!BillingReader.getContributions().some((r) => r.meter === body.meter))
    throw new HttpError(
      409,
      `${body.meter} has no reader on this host: its plugin is not running here`,
    );
  await billingReadMeterJob.enqueue({ meter: body.meter });
});

/**
 * "I don't use this" on a live meter, or taking it back: a row of
 * `billing_not_held`, deleted when it is taken back (and the meter read again
 * at once). Marked not held, it is never read (`dueMeters`), so its stored
 * reads stay as they were.
 */
export const handleSetLiveMeterHeld = implement(
  setLiveMeterHeld,
  async ({ body }) => {
    const row = (await loadMeters()).find((m) => m.id === body.meter);
    if (row === undefined) throw new HttpError(404, `No meter ${body.meter}`);
    if (row.meter.source !== "live")
      throw new HttpError(
        400,
        `${body.meter} is ${row.meter.source}: only a live meter is marked here`,
      );
    if (body.held) {
      // Read it again at once: what is stored is from before it was marked
      // unused, and a worktree has no hourly beat.
      const readable = BillingReader.getContributions().some(
        (r) => r.meter === body.meter,
      );
      await db.transaction(async (tx) => {
        await tx
          .delete(_billingNotHeld)
          .where(eq(_billingNotHeld.meter, body.meter));
        if (readable)
          await billingReadMeterJob.enqueue({ meter: body.meter }, { tx });
      });
      return;
    }
    await db
      .insert(_billingNotHeld)
      .values({ meter: body.meter })
      // Marked already: the first mark's date stands.
      .onConflictDoNothing();
  },
);

// ── Reports ──────────────────────────────────────────────────────────────────

/** A live read gave no reading. */
export const BILLING_READ_FAILED_REPORT_KIND = "billing-read-failed";
/** A live reading is near or at its edge (a quota, a low balance, a budget). */
export const BILLING_LEVEL_REPORT_KIND = "billing-level";

const ReadFailedSchema = z.object({
  meter: z.string(),
  label: z.string(),
  // Never `unreachable`: a read that did not reach its provider files nothing.
  reason: z.enum(READER_FAILURES),
  detail: z.string(),
  consoleUrl: z.string().nullable(),
});
type ReadFailedData = z.infer<typeof ReadFailedSchema>;

const LevelSchema = z.object({
  meter: z.string(),
  label: z.string(),
  level: z.enum(["warn", "limit"]),
  /** What the edge is tied to (a reset, a renewal, an expiry): a new one files again. */
  edge: z.string(),
  consoleUrl: z.string().nullable(),
});
type LevelData = z.infer<typeof LevelSchema>;

/**
 * What a reading's edge is tied to — the reset, renewal or expiry it is
 * measured until, a spend's period (its declared `period` at the read's
 * clock: next month's crossing is a new report), or — for a balance that
 * never expires — the UTC day it crossed its line (a top-up and a later dip
 * is a new crossing) — or `"none"`.
 */
function edgeOf(decl: LiveMeterDecl, r: Reading, now: Date): string {
  switch (r.kind) {
    case "quota":
      return r.resetsAt ?? "none";
    case "plan":
      return r.extra?.resetsAt ?? r.renewsAt ?? "none";
    case "balance":
      return r.expiresAt ?? `crossed ${now.toISOString().slice(0, 10)}`;
    case "spend":
      if (decl.kind !== "spend")
        throw new Error(
          `[billing] a ${decl.kind} meter (${decl.label}) read a spend`,
        );
      return periodKey(decl.period, now);
    default:
      return r satisfies never;
  }
}

const LEVEL_RANK = { ok: 0, warn: 1, limit: 2 } as const;

/**
 * The reports one read at `now` files: its failure, or the level its reading
 * reached. `previous` is the meter's newest reading before this read.
 * - No credential on a meter never read files nothing: equin not being set
 *   up for a service is its state (`not-set-up`), not a failure. One that
 *   read before has LOST its credential: that is a failure, filed.
 * - A balance that never expires files on the crossing only (its previous
 *   reading was at a lower level), keyed by that day: it has no reset or
 *   period to key it by, and a top-up then a new dip is a new report.
 * - A read that never reached the provider files nothing (the health row
 *   reads it as caused by the internet).
 * Pure.
 */
export function liveReports(
  meter: string,
  decl: LiveMeterDecl,
  consoleUrl: string | null,
  result: ReadResult,
  { now, previous }: { now: Date; previous: Reading | null },
): ServerReport[] {
  const { label } = decl;
  if (!result.ok) {
    if (result.reason === "no-credential" && previous === null) return [];
    // Not the meter's failure: the provider could not be reached (the
    // machine offline, its name not resolving). The health row shows it,
    // caused by the internet; the next read asks again.
    if (result.reason === "unreachable") return [];
    const data: ReadFailedData = {
      meter,
      label,
      reason: result.reason,
      detail: result.detail,
      consoleUrl,
    };
    return [
      {
        kind: BILLING_READ_FAILED_REPORT_KIND,
        message: `${label} could not be read (${result.reason}): ${result.detail}`,
        data,
      },
    ];
  }
  const level = meterLevel(decl, result.reading);
  if (level === "ok") return [];
  if (
    result.reading.kind === "balance" &&
    result.reading.expiresAt === null &&
    previous !== null &&
    LEVEL_RANK[meterLevel(decl, previous)] >= LEVEL_RANK[level]
  )
    return [];
  const data: LevelData = {
    meter,
    label,
    level,
    edge: edgeOf(decl, result.reading, now),
    consoleUrl,
  };
  return [
    {
      kind: BILLING_LEVEL_REPORT_KIND,
      message: `${label} is ${level === "limit" ? "at its limit" : "near its limit"}`,
      data,
    },
  ];
}

function renderReadFailed(row: ReportRow): {
  title: string;
  description: string;
} {
  const d = ReadFailedSchema.parse(row.data);
  return {
    title: `[billing] ${d.label} could not be read (${d.reason})`,
    description: [
      `The live meter \`${d.meter}\` (${d.label}) got no reading: **${d.reason}** — ${d.detail}`,
      "",
      d.reason === "no-credential"
        ? "Equin does not hold the credential this read needs: the detail says what to set up."
        : d.reason === "refused"
          ? "The provider refused the read: check the credential's permissions."
          : "The provider answered something the reader cannot parse: its API may have changed.",
      d.consoleUrl === null ? "" : `\nProvider billing: ${d.consoleUrl}`,
      "",
      `**Occurrences:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

export const billingReadFailedKind = ReportKind({
  kind: BILLING_READ_FAILED_REPORT_KIND,
  schema: ReadFailedSchema,
  fingerprint: (d: ReadFailedData) => `${d.meter}:${d.reason}`,
  meta: {
    tag: "[billing]",
    notif: "A billing meter could not be read",
    variant: "warning",
    category: "error",
  },
  renderTask: renderReadFailed,
});

function renderLevel(row: ReportRow): { title: string; description: string } {
  const d = LevelSchema.parse(row.data);
  return {
    title: `[billing] ${d.label} is ${d.level === "limit" ? "at its limit" : "near its limit"}`,
    description: [
      `The live meter \`${d.meter}\` (${d.label}) read ${d.level === "limit" ? "at or past its limit (a balance: nothing left)" : "past 80% of its limit, on pace to pass it, or (a balance) at or below its declared floor"}${d.edge === "none" ? "" : ` (${d.edge})`}.`,
      "",
      `See Debug → Subscriptions & quotas${d.consoleUrl === null ? "" : `, and the provider's billing page (${d.consoleUrl})`}.`,
      "",
      `**Occurrences:** ${row.count}`,
      `**First seen:** ${row.firstSeenAt.toISOString()}`,
    ].join("\n"),
  };
}

export const billingLevelKind = ReportKind({
  kind: BILLING_LEVEL_REPORT_KIND,
  schema: LevelSchema,
  fingerprint: (d: LevelData) => `${d.meter}@${d.edge}:${d.level}`,
  meta: {
    tag: "[billing]",
    notif: "A billing meter is near its limit",
    variant: "warning",
    category: "error",
  },
  renderTask: renderLevel,
});
