import { and, asc, count, desc, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  nullable,
  parsed,
} from "@plugins/database/plugins/sql-projection/server";
import type {
  LiveCutKey,
  LiveDecodedGroupQuery,
  LiveDecodedQuery,
  LiveKeyDirection,
} from "@plugins/network/plugins/live/core";
import type { Filter } from "@plugins/network/plugins/live/plugins/filter/core";
import { filterSql } from "@plugins/network/plugins/live/plugins/filter/server";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { siteSubscriberIdKind } from "@plugins/apps/plugins/deploy/plugins/site-subscribers/plugins/intake/core";
import { siteSubscribers } from "@plugins/apps/plugins/deploy/plugins/site-subscribers/plugins/intake/server";
import {
  SUBSCRIBER_STATUSES,
  parseSiteSubscriberRowId,
  siteSubscriberRowId,
  siteSubscribersList,
  type SiteSubscriberRow,
} from "../../core";

// The list's questions over one site's `site_subscribers`, in the intake's
// own table names: `served.ts` runs them inside `readSiteMirror` (a read-only
// snapshot whose search_path is this computer's copy of the site's table), a
// test on a throwaway database's own table. `ip_hash` and
// `unsubscribe_token`, which never leave the box, are never selected.
//
// The window is a keyset on `(created_at cut to ms, id)`: the instant's `$key`
// text is `Date#toISOString()` (what the row's `createdAt` holds), then the
// intake's id in the `C` collation — within one deployment the row id
// (`<deploymentId>/<subscriberId>`) orders exactly as the subscriber id.

export type WindowQuery = LiveDecodedQuery<
  (typeof siteSubscribersList.sortable)[number]
>;
export type GroupQuery = LiveDecodedGroupQuery<
  keyof typeof siteSubscribersList.filterable & string
>;

const createdAtMs = sql`date_trunc('milliseconds', ${siteSubscribers.createdAt})`;

/** `status`, derived from the intake's columns (see `SUBSCRIBER_STATUSES`). */
const statusSql = sql`(CASE
  WHEN ${siteSubscribers.verdict} = 'spam' THEN 'spam'
  WHEN ${siteSubscribers.unsubscribedAt} IS NOT NULL THEN 'unsubscribed'
  ELSE 'subscribed' END)`;

/** The columns a row is built from — never `ip_hash` or `unsubscribe_token`, which the copy does not have. */
const COLUMNS = {
  id: siteSubscribers.id,
  createdAt: siteSubscribers.createdAt,
  email: siteSubscribers.email,
  source: siteSubscribers.source,
  host: siteSubscribers.host,
  page: siteSubscribers.page,
  verdict: siteSubscribers.verdict,
  spamReason: siteSubscribers.spamReason,
  unsubscribedAt: siteSubscribers.unsubscribedAt,
  status: statusSql.mapWith(
    parsed(z.enum(SUBSCRIBER_STATUSES), "deploy-site-subscribers.list.status"),
  ),
};

/**
 * The deployment a read names: every read is scoped (`where: { deploymentId }`,
 * ANDed at the top of the canonical filter). `none` when the filter matches
 * nothing at all — the canonical form folds an `and` holding an always-false
 * child into `{ or: [] }`, scope included — so the read answers empty. A read
 * that names no deployment otherwise is a bug in its caller: there is no copy
 * of "every site" to answer it from.
 */
export function deploymentOf(
  where: Filter | undefined,
): { kind: "none" } | { kind: "deployment"; id: string } {
  if (where !== undefined && "or" in where && where.or.length === 0) {
    return { kind: "none" };
  }
  const clauses =
    where === undefined ? [] : "and" in where ? where.and : [where];
  for (const c of clauses) {
    if (
      "column" in c &&
      c.column === "deploymentId" &&
      c.op === "eq" &&
      typeof c.operand === "string"
    ) {
      return { kind: "deployment", id: c.operand };
    }
  }
  throw new Error(
    `deploy-site-subscribers.list: a read names no deployment (where: { deploymentId }) — got ${JSON.stringify(where)}`,
  );
}

/** Each filterable field's SQL over one deployment's copy (its scope is a constant). */
function targetsOf(
  deploymentId: string,
): Record<keyof typeof siteSubscribersList.filterable, SQL> {
  return {
    deploymentId: sql`${deploymentId}::text`,
    email: sql`${siteSubscribers.email}`,
    source: sql`${siteSubscribers.source}`,
    page: sql`${siteSubscribers.page}`,
    createdAt: createdAtMs,
    status: statusSql,
    spamReason: sql`${siteSubscribers.spamReason}`,
  };
}

/** `where` over one deployment's copy: its scope clause holds by construction. */
function whereSql(deploymentId: string, where: Filter | undefined): SQL {
  return (
    filterSql(where, targetsOf(deploymentId), siteSubscribersList.filterable) ??
    sql`TRUE`
  );
}

function toRow(
  deploymentId: string,
  r: {
    id: string;
    createdAt: Date;
    email: string;
    source: SiteSubscriberRow["source"];
    host: string;
    page: string;
    verdict: SiteSubscriberRow["verdict"];
    spamReason: SiteSubscriberRow["spamReason"];
    unsubscribedAt: Date | null;
    status: SiteSubscriberRow["status"];
  },
): SiteSubscriberRow {
  return {
    ...r,
    id: siteSubscriberRowId(deploymentId, r.id),
    subscriberId: r.id,
    deploymentId,
  };
}

/** The window's one order — `createdAt`, the only sort. */
function directionOf(q: WindowQuery): LiveKeyDirection {
  const [first, ...rest] = q.orderBy;
  if (first === undefined || first[0] !== "createdAt" || rest.length > 0) {
    throw new Error(
      `deploy-site-subscribers.list: the window is ordered by \`createdAt\` alone — got ${JSON.stringify(q.orderBy)}`,
    );
  }
  return first[1];
}

/** A cut's instant and subscriber id; a subscriber's `createdAt` is never NULL. */
function cutOf(cut: LiveCutKey, which: string): { at: SQL; id: string } {
  const [instant, rowId] = cut;
  if (instant == null || rowId == null) {
    throw new Error(
      `deploy-site-subscribers.list: the ${which} cut ${JSON.stringify(cut)} has no instant or id`,
    );
  }
  return {
    at: sql`${instant}::timestamptz`,
    id: parseSiteSubscriberRowId(rowId).subscriberId,
  };
}

/** Rows strictly past `cut` in the window's order (the instant in `dir`, the id ascending). */
function afterSql(cut: LiveCutKey, dir: LiveKeyDirection): SQL {
  const { at, id } = cutOf(cut, "after");
  return sql`(${createdAtMs} ${sql.raw(dir === "desc" ? "<" : ">")} ${at}
    OR (${createdAtMs} = ${at} AND ${siteSubscribers.id} COLLATE "C" > ${id}))`;
}

/** Rows at or before `cut` in the window's order. */
function untilSql(cut: LiveCutKey, dir: LiveKeyDirection): SQL {
  const { at, id } = cutOf(cut, "until");
  return sql`(${createdAtMs} ${sql.raw(dir === "desc" ? ">" : "<")} ${at}
    OR (${createdAtMs} = ${at} AND ${siteSubscribers.id} COLLATE "C" <= ${id}))`;
}

/** A grouped column's value: a text column, the derived status, or `spam_reason` (null on an accepted row). */
const groupValue = nullable(
  parsed(z.string(), "deploy-site-subscribers.list:groups.value"),
);

/** What a read runs on: a replica snapshot's transaction, or (in a test) a database. */
type Reader = Pick<NodePgDatabase, "select">;

/** One window of a deployment's subscribers: `where`, in `createdAt` order (the id breaking ties), inside `(after, until]`. */
export async function readListWindow(
  tx: Reader,
  deploymentId: string,
  q: WindowQuery,
): Promise<SiteSubscriberRow[]> {
  const dir = directionOf(q);
  const rows = await tx
    .select(COLUMNS)
    .from(siteSubscribers)
    .where(
      and(
        whereSql(deploymentId, q.where),
        q.after === undefined ? undefined : afterSql(q.after, dir),
        q.until === undefined ? undefined : untilSql(q.until, dir),
      ),
    )
    .orderBy(
      dir === "desc" ? desc(createdAtMs) : asc(createdAtMs),
      sql`${siteSubscribers.id} COLLATE "C" ASC`,
    )
    .limit(q.limit);
  return rows.map((r) => toRow(deploymentId, r));
}

/** A deployment's subscribers by the intake's ids (absent ones left out). */
export async function readListRows(
  tx: Reader,
  deploymentId: string,
  subscriberIds: readonly string[],
): Promise<SiteSubscriberRow[]> {
  const rows = await tx
    .select(COLUMNS)
    .from(siteSubscribers)
    .where(
      inArray(
        siteSubscribers.id,
        subscriberIds.map((id) => siteSubscriberIdKind.key(id)),
      ),
    );
  return rows.map((r) => toRow(deploymentId, r));
}

/** A grouping's order: by count — no field of a subscriber is a number to total. */
function groupOrderSql(q: GroupQuery): SQL {
  const [measure, direction] = q.order;
  if (measure !== "count") {
    throw new Error(
      `deploy-site-subscribers.list: a grouping is ordered by count, not ${measure}`,
    );
  }
  return direction === "desc" ? desc(count()) : asc(count());
}

/** A deployment's subscribers grouped by one field: by count, then value. */
export function readListGroups(
  tx: Reader,
  deploymentId: string,
  q: GroupQuery,
): Promise<{ value: string | null; count: number }[]> {
  // An instant groups as its ISO text (`Date#toISOString()`, the `$key`
  // spelling), cut to ms as the row's `createdAt` holds it.
  const target =
    q.groupBy === "createdAt"
      ? sql`to_char(${createdAtMs} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : targetsOf(deploymentId)[q.groupBy];
  return tx
    .select({ value: target.mapWith(groupValue), count: count() })
    .from(siteSubscribers)
    .where(whereSql(deploymentId, q.where))
    .groupBy(target)
    .orderBy(groupOrderSql(q), sql`1 NULLS LAST`)
    .limit(q.limit);
}

/** How many of a deployment's subscribers match `where`. */
export async function readListCount(
  tx: Reader,
  deploymentId: string,
  where: Filter | undefined,
): Promise<number> {
  const [row] = await tx
    .select({ count: count() })
    .from(siteSubscribers)
    .where(whereSql(deploymentId, where));
  return row!.count;
}

/** `:rows` ids grouped by the deployment whose copy holds them. */
export function subscriberIdsByDeployment(
  ids: readonly string[],
): Map<string, string[]> {
  const byDeployment = new Map<string, string[]>();
  for (const id of ids) {
    const { deploymentId, subscriberId } = parseSiteSubscriberRowId(id);
    byDeployment.set(deploymentId, [
      ...(byDeployment.get(deploymentId) ?? []),
      subscriberId,
    ]);
  }
  return byDeployment;
}
