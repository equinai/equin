import { eq, sql } from "drizzle-orm";
import type { Db } from "@plugins/database/server";
import {
  overageCost,
  periodKey,
  periodResetsAt,
  type CountedQuotaDecl,
  type Money,
} from "../../core";
import { _billingCounts } from "./tables";

/** `billing_counts.units` is a 32-bit integer, and an overage meter counts micros in it. */
const MAX_BUDGET_MICROS = 2 ** 31 - 1;

/** One charge, resolved to its meter: `units` on `<service>.<meter>`. */
export interface CountedCharge {
  meter: string;
  decl: CountedQuotaDecl;
  units: number;
  /** For an `overage-budget` quota: the spend meter its billed units' cost is counted on (`<service>.<meter>`). */
  overageMeter: string | null;
}

/** One meter's count moved by a charge: from `before` to `after` in `periodKey`. */
export interface CountedMove {
  meter: string;
  decl: CountedQuotaDecl;
  periodKey: string;
  before: number;
  after: number;
}

/**
 * A quota that refused a charge — spent (`block`), or with its overage budget
 * spent (`budget` then says it): `used` of its limit in `periodKey`, as read
 * after the refusal.
 */
export interface RefusedCharge {
  meter: string;
  decl: CountedQuotaDecl;
  periodKey: string;
  used: number;
  resetsAt: string | null;
  /** The overage budget the call would have passed, or `null`: the quota itself blocks. */
  budget: Money | null;
}

/** What counting a call's charges answered. */
export type ChargeOutcome =
  { ok: true; counted: CountedMove[] } | { ok: false; refused: RefusedCharge };

/** Thrown inside the counting transaction to roll back every charge of a refused call. */
class QuotaRefused extends Error {
  override name = "QuotaRefused";
  constructor(
    readonly charge: CountedCharge,
    readonly periodKey: string,
    readonly budget: Money | null,
  ) {
    super(`${charge.meter} is spent`);
  }
}

/**
 * Count a call's charges, all or none, in the periods `now` falls in. Each is
 * one atomic upsert answering the new count; a blocking quota's upsert adds
 * nothing when the sum would pass its limit, and then the whole call is
 * refused (every charge rolled back). An `allow-overage` quota always counts.
 *
 * An `overage-budget` quota counts too, and the cost of the units past its
 * limit is counted on its overage meter (micros, in the same table) by the
 * same kind of upsert, refused when the sum would pass `overageBudget()` — so
 * quotas sharing a budget, and calls racing for its last cents, cannot
 * together pass it. The overage rows are taken after every quota row, in id
 * order (the deadlock rule below holds).
 *
 * Charges are counted in meter-id order, so two calls charging the same
 * meters in different orders cannot deadlock on each other's rows.
 */
export async function chargeMeters(
  db: Db,
  charges: readonly CountedCharge[],
  now: Date,
  overageBudget: (() => Money) | null,
): Promise<ChargeOutcome> {
  for (const c of charges)
    if (!Number.isSafeInteger(c.units) || c.units <= 0)
      throw new Error(
        `[billing] ${c.meter}: a charge is a positive whole number of ${c.decl.unit}, got ${c.units}`,
      );
  const ordered = [...charges].sort((a, b) =>
    a.meter < b.meter ? -1 : a.meter > b.meter ? 1 : 0,
  );
  try {
    const counted = await db.transaction(async (tx) => {
      const moves: CountedMove[] = [];
      const billed: { charge: CountedCharge; key: string; cost: Money }[] = [];
      for (const c of ordered) {
        const key = periodKey(c.decl.period, now);
        const block = c.decl.onLimit === "block";
        const refuse = (): never => {
          throw new QuotaRefused(c, key, null);
        };
        if (block && c.units > c.decl.limit) refuse();
        const rows = await tx
          .insert(_billingCounts)
          .values({
            countKey: `${c.meter}@${key}`,
            meter: c.meter,
            periodKey: key,
            units: c.units,
          })
          .onConflictDoUpdate({
            target: _billingCounts.countKey,
            set: {
              units: sql`${_billingCounts.units} + ${c.units}`,
              lastCountedAt: sql`now()`,
            },
            ...(block
              ? {
                  setWhere: sql`${_billingCounts.units} + ${c.units} <= ${c.decl.limit}`,
                }
              : {}),
          })
          .returning({ units: _billingCounts.units });
        const row = rows[0];
        if (row === undefined) refuse();
        moves.push({
          meter: c.meter,
          decl: c.decl,
          periodKey: key,
          before: row!.units - c.units,
          after: row!.units,
        });
        if (c.decl.overage !== undefined) {
          const past =
            row!.units - Math.max(row!.units - c.units, c.decl.limit);
          if (past > 0)
            billed.push({
              charge: c,
              key,
              cost: overageCost(c.decl.overage, past),
            });
        }
      }
      billed.sort((a, b) =>
        a.charge.overageMeter! < b.charge.overageMeter! ? -1 : 1,
      );
      for (const { charge, key, cost } of billed) {
        if (overageBudget === null || charge.overageMeter === null)
          throw new Error(
            `[billing] ${charge.meter} has an overage budget nothing reads: declare the service's overageBudget`,
          );
        const budget = overageBudget();
        if (budget.currency !== cost.currency)
          throw new Error(
            `[billing] ${charge.meter} is billed in ${cost.currency}, its overage budget is in ${budget.currency}: never converted`,
          );
        if (budget.micros > MAX_BUDGET_MICROS)
          throw new Error(
            `[billing] ${charge.overageMeter}: an overage budget of ${budget.micros} micros is more than its count can hold (${MAX_BUDGET_MICROS})`,
          );
        const refuse = (): never => {
          throw new QuotaRefused(charge, key, budget);
        };
        if (cost.micros > budget.micros) refuse();
        const rows = await tx
          .insert(_billingCounts)
          .values({
            countKey: `${charge.overageMeter}@${key}`,
            meter: charge.overageMeter,
            periodKey: key,
            units: cost.micros,
          })
          .onConflictDoUpdate({
            target: _billingCounts.countKey,
            set: {
              units: sql`${_billingCounts.units} + ${cost.micros}`,
              lastCountedAt: sql`now()`,
            },
            setWhere: sql`${_billingCounts.units} + ${cost.micros} <= ${budget.micros}`,
          })
          .returning({ units: _billingCounts.units });
        if (rows[0] === undefined) refuse();
      }
      return moves;
    });
    return { ok: true, counted };
  } catch (err) {
    if (!(err instanceof QuotaRefused)) throw err;
    const { charge, periodKey: key, budget } = err;
    // The count the refusal saw, read after the rollback: what the refusal's
    // report says (another call may have moved it since — a report, not a gate).
    const [row] = await db
      .select({ units: _billingCounts.units })
      .from(_billingCounts)
      .where(eq(_billingCounts.countKey, `${charge.meter}@${key}`));
    const resetsAt = periodResetsAt(charge.decl.period, key);
    return {
      ok: false,
      refused: {
        meter: charge.meter,
        decl: charge.decl,
        periodKey: key,
        used: row?.units ?? 0,
        resetsAt: resetsAt === null ? null : resetsAt.toISOString(),
        budget,
      },
    };
  }
}
