import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { claudeSpendHoursView } from "@plugins/infra/plugins/claude-cli/plugins/usage-ledger/plugins/pricing/server";
import {
  adaptedSpend,
  month,
  periodKey,
  type AdaptedState,
} from "@plugins/integrations/plugins/billing/core";
import {
  declareExternalService,
  defineBillingAdapter,
} from "@plugins/integrations/plugins/billing/server";
import { _claudeAccountSpendCarryover } from "./tables";

const SPEND_MONTH = month("UTC");

/**
 * Claude Code as an external service: equin runs it as a program (the Claude
 * CLI), so it has no HTTP client; what its agents spend is priced from the
 * token ledger every session already feeds, read by the adapter below.
 * Not billed: the Claude plan the CLI is signed in with pays for it — the
 * number is what the same use would cost at API prices.
 */
export const claudeCodeService = declareExternalService({
  id: "claude-code",
  provider: "anthropic",
  account: "claude",
  transport: "subprocess",
  consoleUrl: "https://claude.ai/settings/usage",
  cost: {
    meters: {
      "api-spend": adaptedSpend({
        label: "Claude Code at API prices",
        period: SPEND_MONTH,
        ledger:
          "the priced token ledger (claude_spend_hours_v) of every agent equin ran, on every Claude account, plus the carried-over legacy days",
        billed: false,
      }),
    },
  },
  limits: {
    uncounted:
      "Claude Code runs under the Claude Max plan's limits (the 5-hour session window and the weekly limit), which no API tells equin, so no meter keeps them.",
  },
});

const SpendRow = z.object({
  costUsd: z.number(),
  /** The latest priced hour, in epoch ms (raw SQL reads a timestamptz as text). */
  atMs: z.number().nullable(),
});

/** This UTC month's spend over every account, and the latest hour it covers. */
async function readClaudeSpend(): Promise<{ "api-spend": AdaptedState }> {
  const key = periodKey(SPEND_MONTH, new Date());
  const start = `${key}-01T00:00:00.000Z`;
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const v = claudeSpendHoursView;
  const c = _claudeAccountSpendCarryover;
  const [row] = await executeRows(db, {
    label: "claude code spend this month",
    query: sql`
      SELECT coalesce(sum(cost_usd), 0)::float8 AS "costUsd",
             (extract(epoch FROM max(at)) * 1000)::float8 AS "atMs"
        FROM (
          SELECT coalesce(${v.costUsd}, 0) AS cost_usd, ${v.hour} AS at
            FROM ${v}
           WHERE ${v.hour} >= ${start}::timestamptz
             AND ${v.hour} < ${end.toISOString()}::timestamptz
          UNION ALL
          SELECT ${c.costUsd}, NULL::timestamptz
            FROM ${c}
           WHERE ${c.day} >= ${key + "-01"}::date
             AND ${c.day} < ${end.toISOString().slice(0, 10)}::date
        ) spend`,
    row: SpendRow,
  });
  if (row === undefined) throw new Error("an aggregate answers one row");
  return {
    "api-spend": {
      kind: "spend",
      periodKey: key,
      amount: { micros: Math.round(row.costUsd * 1_000_000), currency: "USD" },
      at: row.atMs === null ? null : new Date(row.atMs).toISOString(),
    },
  };
}

/** Re-read on every write to the ledger, its prices, or the carried-over days. */
export const claudeCodeBillingAdapter = defineBillingAdapter(
  claudeCodeService,
  {
    reads: {
      tables: [claudeSpendHoursView, _claudeAccountSpendCarryover],
      reason: "this month's priced usage over every account",
    },
    read: readClaudeSpend,
  },
);
