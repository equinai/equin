import {
  and,
  Column,
  count,
  getTableName,
  is,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db as realDb } from "@plugins/database/server";
import type {
  ResourceParams,
  ServerResourceOptions,
} from "@plugins/network/plugins/live/plugins/resource-runtime/core";
import type {
  FullRoute,
  MemberNote,
  MemberRoute,
  ReachPlan,
  TupleUse,
} from "@plugins/network/plugins/live/plugins/resource-runtime/plugins/routing/core";
import {
  BASE_RELATION,
  type JoinSpec,
} from "@plugins/network/plugins/live/plugins/query-resource/core";
import {
  compileJoins,
  joinRoutes,
  routeColumnsOf,
  type JoinPlan,
} from "./joins";
import {
  BASE_ROUTE_ID,
  baseIdentityRoute,
  compiledMemberReachPlan,
  compiledReachPlan,
  routedBase,
  type RoutedBase,
} from "./routes";
import type { QueryDb, QueryStep, ReadingKeySql, RoutedSource } from "./spec";

// The grouping compiler — a collection's `:groups` sibling (network/live's
// `serveCollection`): one push value per grouping tuple,
//
//   SELECT col AS value, count(*) AS count FROM <table> WHERE <where>
//   GROUP BY col ORDER BY count(*) DESC, col ASC NULLS LAST LIMIT n
//
// — plus `sum(other)` when the tuple totals a column, and that total, the
// count or the value itself, either way, leading the order when it says so
// (`groupsOrderBy`).
//
// ROUTED like the window and point siblings it serves beside, through the
// non-keyed `reach` arm: one `full` route on the base table and one per
// declared join (`./routes`, `./joins`), so a write to a table a grouping reads
// recomputes it and a write to any other table reaches none — without
// depending on a captured read-set. A grouping reads a join only when its
// grouped column or its `where` references it (or it is a required lookup the
// database does not enforce — `JoinPlan.enforced`): a
// 1:1 LEFT join that nothing references changes no count, so it is not joined,
// and its writes reach none of those tuples. Rendered here, beside the window
// compiler, so the relations its SQL reads and the ones its routes name come
// from one declaration.
//
// Split like the window compiler (`./arm-plan`): `planGroupArm` plans one
// relation set — its routes, each tuple's reads and the SQL it renders — and
// `compileArmGroups` turns arms into the loader and the reach plan.
// `compileGroupsQuery` is the 1-arm case.

// Every table a grouping reads can move its counts, so every use is membership.
const MEMBERSHIP: TupleUse = { role: "membership" };

/**
 * The most host ids a grouping tuple notes per set (`compileArmGroups`): the
 * ids it counted, and per table the candidates a write to it could bring in
 * — held per subscribed tuple so a write naming none of them reaches nothing.
 * A bound on what one tuple holds, not on what it counts: past it the tuple
 * notes no members and every write to a relation it reads recomputes it, as
 * before; a candidate set past it is
 * "any host" for its table. The largest supervisor tree's status grouping
 * counts 198 tasks on main (2026-12-10).
 */
export const GROUP_MEMBERS_MAX = 1000;

/** One tuple's grouping, decoded from its params by the caller. */
export interface GroupsQuery {
  /** The column whose values are grouped: a base column, or a join's rendered one (see `ReadColumn`). */
  column: PgColumn | SQL;
  /** The collection's base membership ∧ the tuple's filter; `undefined` = none. */
  where: SQL | undefined;
  /**
   * `where` as the conjuncts it ANDs (`where` = their AND), so a member-noting
   * tuple can tell which of them a write to one table cannot move. Absent:
   * `where` is one conjunct.
   */
  conjuncts?: readonly SQL[];
  /** At most this many groups. */
  limit: number;
  /** The number column each group totals (`sum`, NULLs as 0); absent: none. */
  sum?: PgColumn | SQL;
  /** What the groups are ordered by, the value breaking ties. */
  order: GroupsOrder;
  /**
   * What a text `column` sorts by among its values (network/live/filter's
   * `groupValueKeySql`); absent: the value itself does.
   */
  valueKey?: ReadingKeySql;
  /**
   * Called with every non-NULL group value; throws on a value the caller's row
   * type cannot hold (a stored value outside the schema), so it fails loudly
   * instead of reaching the wire.
   */
  check: (value: unknown) => void;
}

/** What leads a grouping's order, and the way it is read — `"sum"` only with a `sum` column. */
export type GroupsOrder = readonly ["count" | "sum" | "value", "asc" | "desc"];

/** `sum(column)` as a number: NULLs, and a group of only NULLs, are 0. */
export function sumSql(column: PgColumn | SQL): SQL<number> {
  return sql`coalesce(sum(${column}), 0)::float8`.mapWith(Number);
}

/**
 * A grouping's ORDER BY: a number of the group's own, equal ones by value
 * ascending — or the value, either way. The value is named by its ordinal
 * (`1`), and a text one's key (`valueKey`) is computed once per group: of a
 * plain column as it is, of an expression through `min`, over rows that all
 * hold the same value — rendered bare, it would read the column outside the
 * GROUP BY's own expression (see `query` below).
 */
export function groupsOrderBy(
  {
    order: [measure, direction],
    valueKey,
  }: Pick<GroupsQuery, "order" | "valueKey">,
  value: PgColumn | SQL,
  numbers: { count: SQL; sum: SQL },
): SQL[] {
  const dir = sql.raw(direction === "desc" ? "DESC" : "ASC");
  const valueDir = measure === "value" ? dir : sql.raw("ASC");
  const key = valueKey?.(
    is(value, Column) ? sql`${value}` : sql`min(${value})`,
  );
  return [
    ...(measure === "value" ? [] : [sql`${numbers[measure]} ${dir}`]),
    ...(key === undefined ? [] : [sql`${key} ${valueDir} NULLS LAST`]),
    sql`1 ${valueDir} NULLS LAST`,
  ];
}

export interface GroupsQuerySpec<P extends ResourceParams> {
  /** The table to read — never a view (see `RoutedSource`). */
  from: RoutedSource;
  /** The per-tuple grouping query. */
  query: (params: P) => GroupsQuery;
  /** The relations joined onto `from` (see `JoinSpec`), each joined only by the tuples that read it. */
  joins?: readonly JoinSpec[];
  /** The host's identity column — what a `keyed-side` join matches. */
  hostPk?: PgColumn;
  /**
   * Every column a grouping's `column` / `sum` / `where` may read — rendered columns,
   * or fragments standing for them (a static predicate) — the universe its
   * routes' `columns` are cut from; a tuple reading outside it throws. Absent,
   * every column of every relation is a route column.
   */
  reads?: readonly (PgColumn | SQL)[];
  /** Test seam. Defaults to the real per-worktree drizzle `db`. */
  db?: QueryDb;
}

/** The compiled `:groups` server half — the two-arg `defineResource` opts. */
export type CompiledGroups<
  Row,
  P extends ResourceParams,
> = ServerResourceOptions<Row[], P> & { mode: "push"; reach: ReachPlan<P> };

/** One grouping tuple of an arm: its decoded query, the joins its SQL reads, and its uses. */
export interface GroupTuple {
  q: GroupsQuery;
  included: ReadonlySet<string>;
  uses: ReadonlyMap<string, TupleUse>;
  /**
   * The relations that decide WHICH rows the tuple counts — the base, the
   * unenforced required lookups, the `where`'s relations and what they hang
   * off. Every
   * other included relation is read by the grouped value only: a write to it
   * moves the count of the rows it touches, never which rows are counted.
   */
  membership: ReadonlySet<string>;
  /** The base columns whose change may move which rows the tuple counts. */
  baseMoves: readonly string[];
  /**
   * The `where`'s conjuncts, each with the relations it reads (and what they
   * hang off) and the tables a write to which may move it: those relations'
   * tables, and the base's when a join it reads is keyed by a base column
   * other than the host's id (a lookup through a foreign key).
   */
  conjuncts: readonly {
    sql: SQL;
    relations: ReadonlySet<string>;
    tables: ReadonlySet<string>;
  }[];
}

/** One relation set a grouping counts over — see `planGroupArm`. */
export interface GroupArmPlan<Row, P extends ResourceParams> {
  label: string;
  base: RoutedBase;
  joins: JoinPlan;
  /** The host's identity column (`GroupsQuerySpec.hostPk`) — what a member is. */
  hostPk: PgColumn | undefined;
  /**
   * The required lookups every tuple joins — those the database does not
   * enforce (`JoinPlan.enforced`). An enforced one filters no host, so it is
   * joined only by a tuple reading it, and its existence is no hidden filter
   * on the candidates (`candidatesOf`).
   */
  forced: ReadonlySet<string>;
  db: QueryDb;
  /** One `full` route per relation: any written row may move a count. */
  routes: readonly FullRoute[];
  /** One tuple's grouping and the joins its SQL reads. */
  tuple(params: P): GroupTuple;
  /** The tuple's grouping query — rendered, never executed. */
  query(tuple: GroupTuple): QueryStep<Row>;
  /**
   * The host ids satisfying `conjuncts` (a subset of the tuple's), at most
   * `GROUP_MEMBERS_MAX + 1` of them — rendered, never executed.
   */
  candidates(
    conjuncts: GroupTuple["conjuncts"],
    hostPk: PgColumn,
  ): QueryStep<{ id: string }>;
}

/**
 * Plan one grouping arm. Misuse (a view `from`, an undeclared relation) throws
 * here, at module eval.
 */
export function planGroupArm<
  Row extends { value: unknown; count: number },
  P extends ResourceParams,
>(label: string, spec: GroupsQuerySpec<P>): GroupArmPlan<Row, P> {
  const base = routedBase(spec.from, label);
  // One boundary cast — the `compileWindowQuery` precedent.
  const db: QueryDb = spec.db ?? (realDb as unknown as QueryDb);
  // `JoinSpec` only: a rollup, children or closure join is a tsc error on
  // `GroupsQuerySpec.joins`, and `compileJoins` refuses one a cast let through
  // (C9 / D24 of research/2026-10-06-global-scoped-change-routing-p8-v3.md) —
  // the `full` route minted per join below would name the rollup table, which
  // no route may (A1), and a grouping has no host rows to aggregate children of.
  const joins = compileJoins(base, spec.joins ?? [], spec.hostPk, label);
  const open = spec.reads === undefined;
  const columnsOf = routeColumnsOf(
    joins,
    base,
    joins.columnsIn(spec.reads ?? []),
    open,
  );
  const tableOf = (relation: string): string => {
    if (relation === BASE_RELATION) return base.name;
    const join = joins.joins.find((j) => j.alias === relation);
    if (join === undefined) {
      throw new Error(`${label}: no join "${relation}" to read a table of`);
    }
    return getTableName(join.table);
  };
  const reason = (relation: string): string =>
    relation === BASE_RELATION
      ? "a grouping counts every row its filter matches — any written row may move a count"
      : `a grouping over join "${relation}" — any written row of it may move a count`;
  const routes: FullRoute[] = [
    {
      id: BASE_ROUTE_ID,
      table: base.name,
      map: { kind: "full", reason: reason(BASE_RELATION) },
      columns: columnsOf(BASE_RELATION),
    },
    ...joins.joins.map((j): FullRoute => ({
      id: j.alias,
      table: getTableName(j.table),
      map: { kind: "full", reason: reason(j.alias) },
      columns: columnsOf(j.alias),
      // A keyed side reads only its selectors' rows: a write to another
      // scope's or member's rows moves no count.
      ...(j.spec.kind === "keyed-side"
        ? {
            rows: Object.fromEntries(
              j.spec.selectors.map((sel) => [sel.col.name, sel.value]),
            ),
          }
        : {}),
    })),
  ];

  // The required lookups every tuple joins: those the database does not
  // enforce. An enforced one (`JoinPlan.enforced`: a NOT NULL foreign key to
  // the lookup's key) drops no host row, so a tuple joins it only when its
  // grouped column or `where` reads it — and a write to its table (a new task,
  // under `decisions.list`'s task lookup) reaches no tuple that does not.
  const forced = new Set(
    [...joins.required].filter((alias) => !joins.enforced.has(alias)),
  );

  // One tuple's grouping and the joins its SQL reads: the grouped column's and
  // the `where`'s relations, the required lookups the database does not
  // enforce, and what they hang off.
  const tuple = (params: P): GroupTuple => {
    const q = spec.query(params);
    const read = joins.columnsIn([q.column, q.sum, q.where]);
    if (!open) {
      for (const [relation, column] of read) {
        if (!columnsOf(relation).includes(column)) {
          throw new Error(
            `${label}: the grouping reads "${relation}"."${column}", which is not in \`reads\` — the route columns would miss it. Declare it there.`,
          );
        }
      }
    }
    const included = joins.closure([
      ...forced,
      ...read.map(([relation]) => relation),
    ]);
    const uses = new Map<string, TupleUse>([[BASE_RELATION, MEMBERSHIP]]);
    for (const alias of included) uses.set(alias, MEMBERSHIP);
    const whereRead = q.where === undefined ? [] : joins.columnsIn([q.where]);
    const membership = new Set<string>([
      BASE_RELATION,
      ...joins.closure([...forced, ...whereRead.map(([relation]) => relation)]),
    ]);
    // What the `where` reads of the base, and every join condition's base
    // columns (a lookup's foreign key moves what an INNER join keeps).
    const baseMoves = [
      ...new Set(
        [...whereRead, ...joins.conditionColumns]
          .filter(([relation]) => relation === BASE_RELATION)
          .map(([, column]) => column),
      ),
    ];
    const conjuncts = (
      q.conjuncts ?? (q.where === undefined ? [] : [q.where])
    ).map((c) => {
      const read = joins.relationsIn(c);
      const relations = new Set<string>(
        joins.closure([...read].filter((r) => r !== BASE_RELATION)),
      );
      // The host's own id never moves, so a conjunct reading only it of the
      // base (a side row's EXISTS correlated on it — `JoinPlan.sideRow`) is
      // as independent of base writes as a join keyed by it.
      const readsBase = joins
        .columnsIn([c])
        .some(
          ([relation, column]) =>
            relation === BASE_RELATION && column !== spec.hostPk?.name,
        );
      if (readsBase) relations.add(BASE_RELATION);
      const tables = new Set([...relations].map(tableOf));
      for (const j of joins.joins) {
        if (!relations.has(j.alias)) continue;
        const keyedOffBase = joins
          .columnsIn([j.on])
          .some(
            ([relation, column]) =>
              relation === BASE_RELATION && column !== spec.hostPk?.name,
          );
        if (keyedOffBase) tables.add(base.name);
      }
      return { sql: c, relations, tables };
    });
    return { q, included, uses, membership, baseMoves, conjuncts };
  };

  // NULL is its own group (last among equal counts). The grouped value is
  // named by its ORDINAL (`1`) in GROUP BY and ORDER BY: a column that is an
  // expression with bound parameters (an exposed field's `COALESCE(col, $n)`)
  // rendered again gets new `$n`s, which Postgres reads as a different
  // expression from the one selected — so its reading key reads it only
  // through an aggregate (`groupsOrderBy`).
  // A total is named the same way (`3`).
  const query = ({ q, included }: GroupTuple): QueryStep<Row> => {
    let step: QueryStep<Row> = joins.apply(
      db
        .select<Row>({
          value: q.column,
          count: count().as("count"),
          ...(q.sum === undefined ? {} : { sum: sumSql(q.sum).as("sum") }),
        })
        .from(base.table),
      included,
    );
    if (q.where) step = step.where(q.where);
    return step
      .groupBy(sql`1`)
      .orderBy(
        ...groupsOrderBy(q, q.column, { count: sql`count(*)`, sum: sql`3` }),
      )
      .limit(q.limit);
  };

  const candidates = (
    conjuncts: GroupTuple["conjuncts"],
    hostPk: PgColumn,
  ): QueryStep<{ id: string }> => {
    const included = joins.closure([
      ...forced,
      ...conjuncts.flatMap((c) =>
        [...c.relations].filter((r) => r !== BASE_RELATION),
      ),
    ]);
    let step = joins.apply(
      db
        .select<{ id: string }>({
          id: sql`${hostPk}::text`.mapWith(String).as("id"),
        })
        .from(base.table),
      included,
    );
    const where = and(...conjuncts.map((c) => c.sql));
    if (where !== undefined) step = step.where(where);
    return step.limit(GROUP_MEMBERS_MAX + 1);
  };

  return {
    label,
    base,
    joins,
    routes,
    tuple,
    query,
    candidates,
    hostPk: spec.hostPk,
    forced,
    db,
  };
}

/**
 * The grouping loader and reach plan over its one arm. A union's groupings
 * (`./compile-union-window`) reuse each arm's plan — its routes and tuple
 * reads — and render their own summed SQL.
 */
export function compileArmGroups<
  Row extends { value: unknown; count: number },
  P extends ResourceParams,
>(arms: readonly [GroupArmPlan<Row, P>]): CompiledGroups<Row, P> {
  const [arm] = arms;
  const hostPk = arm.hostPk;
  if (hostPk === undefined) {
    const loader = async (params: P): Promise<Row[]> => {
      const t = arm.tuple(params);
      const rows = await arm.query(t);
      for (const row of rows) if (row.value !== null) t.q.check(row.value);
      return rows;
    };
    return {
      mode: "push",
      loader,
      reach: compiledReachPlan<P>(
        arm.routes,
        (params) => arm.tuple(params).uses,
      ),
    };
  }
  const routes = memberRoutes(arm, hostPk);
  const loader: CompiledGroups<Row, P>["loader"] = async (
    params,
    _ctx,
    run,
  ) => {
    const t = arm.tuple(params);
    // The note is read BEFORE the groups: every write committed after a read
    // of it is then judged against it (or lands while this load runs, which
    // recomputes the tuple after it), and one committed before is in the
    // groups too. Read after them, a host deleted in between would be in the
    // count and in no note, and its delete skipped.
    // The members are every host the `where` admits — those in groups past
    // `limit` included: a write to one moves a count even if its group is not
    // shown.
    const members = await readHostIds(arm, t.conjuncts, hostPk);
    const note: MemberNote | null =
      members === null
        ? null
        : {
            members,
            candidates: await candidatesOf(arm, t, members, routes, hostPk),
          };
    const rows = await arm.query(t);
    for (const row of rows) if (row.value !== null) t.q.check(row.value);
    if (note !== null) run?.noteLoaded(note);
    return rows;
  };
  return {
    mode: "push",
    loader,
    reach: compiledMemberReachPlan<P>(routes, (params) =>
      memberUses(arm.tuple(params), routes),
    ),
  };
}

/**
 * The host ids satisfying `conjuncts`, or `null` past `GROUP_MEMBERS_MAX`.
 */
async function readHostIds<Row, P extends ResourceParams>(
  arm: GroupArmPlan<Row, P>,
  conjuncts: GroupTuple["conjuncts"],
  hostPk: PgColumn,
): Promise<ReadonlySet<string> | null> {
  const rows = await arm.candidates(conjuncts, hostPk);
  if (rows.length > GROUP_MEMBERS_MAX) return null;
  const ids = new Set<string>();
  for (const { id } of rows) {
    if (typeof id !== "string") {
      throw new Error(
        `${arm.label}: a host-id read answered ${JSON.stringify(id)}, not the host's id as text`,
      );
    }
    ids.add(id);
  }
  return ids;
}

/**
 * Per table a tuple's `membership`-role member route reads, the hosts a write
 * to it could bring into what the tuple counts: those for which every
 * conjunct of its `where` that reads nothing of that TABLE (under any alias,
 * or through a join keyed by a base column) holds —
 * read now, one query per distinct conjunct subset, at most
 * `GROUP_MEMBERS_MAX` ids (past it, `null`: any host). A relation every
 * conjunct is independent of has the members themselves (a host it touches
 * satisfies the whole `where` exactly when it was counted); one every
 * conjunct reads has `null`. Behind a required (INNER) lookup the database
 * does not enforce (`GroupArmPlan.forced`) the base and the lookups are `null`
 * too: the join's existence is a filter no conjunct states. An enforced one
 * filters nothing.
 */
async function candidatesOf<Row, P extends ResourceParams>(
  arm: GroupArmPlan<Row, P>,
  t: GroupTuple,
  members: ReadonlySet<string>,
  routes: readonly MemberRoute[],
  hostPk: PgColumn,
): Promise<Map<string, ReadonlySet<string> | null>> {
  const requiredTables =
    arm.forced.size === 0
      ? new Set<string>()
      : new Set(
          [BASE_RELATION, ...arm.joins.closure(arm.forced)].map((relation) =>
            relation === BASE_RELATION
              ? arm.base.name
              : getTableName(
                  arm.joins.joins.find((j) => j.alias === relation)!.table,
                ),
          ),
        );
  const bySubset = new Map<string, Promise<ReadonlySet<string> | null>>();
  const subsetOf = (table: string): Promise<ReadonlySet<string> | null> => {
    if (requiredTables.has(table)) return Promise.resolve(null);
    const kept = t.conjuncts.filter((c) => !c.tables.has(table));
    if (kept.length === t.conjuncts.length) return Promise.resolve(members);
    if (kept.length === 0) return Promise.resolve(null);
    const key = kept.map((c) => t.conjuncts.indexOf(c)).join(",");
    let read = bySubset.get(key);
    if (read === undefined) {
      read = readHostIds(arm, kept, hostPk);
      bySubset.set(key, read);
    }
    return read;
  };
  const uses = memberUses(t, routes);
  const byTable = new Map<string, ReadonlySet<string> | null>();
  for (const route of routes) {
    if (route.map.kind === "full") continue;
    if (uses.get(route.id)?.role !== "membership") continue;
    if (byTable.has(route.table)) continue;
    byTable.set(route.table, await subsetOf(route.table));
  }
  return byTable;
}

/**
 * A single-arm grouping's routes when its tuples note their members (see
 * `GROUP_MEMBERS_MAX`): the base an `identity` route on the host's id, and a
 * join keyed by the host's id (an extension, a lookup on the host's own id, a
 * keyed side — hung straight off the base) an `alias` route, so a write names
 * the hosts it touched. Any other join (a lookup the host references, one
 * hung off another join) stays `full`: its rows name no host.
 */
function memberRoutes<Row, P extends ResourceParams>(
  arm: GroupArmPlan<Row, P>,
  hostPk: PgColumn,
): MemberRoute[] {
  const columnsOf = (id: string) =>
    arm.routes.find((r) => r.id === id)!.columns;
  const host = { base: arm.base, pk: hostPk, plan: arm.joins, db: arm.db };
  const base = baseIdentityRoute(arm.base, hostPk, columnsOf(BASE_ROUTE_ID));
  return [
    { ...base, map: base.map as MemberRoute["map"] },
    ...arm.joins.joins.map((j): MemberRoute => {
      const full = arm.routes.find((r) => r.id === j.alias)!;
      if (j.parent !== null) return full;
      const [route] = joinRoutes(j, host, columnsOf);
      return route !== undefined && route.map.kind === "alias"
        ? { ...full, map: route.map }
        : full;
    }),
  ];
}

/**
 * A tuple's uses of the member routes: every relation it reads, the ones
 * that decide which rows it counts as `membership` (the base's `moves` the
 * columns that can), the rest — read by the grouped value only — as `value`.
 */
function memberUses(
  t: GroupTuple,
  routes: readonly MemberRoute[],
): Map<string, TupleUse> {
  const uses = new Map<string, TupleUse>();
  for (const route of routes) {
    if (!t.uses.has(route.id)) continue;
    if (route.id === BASE_ROUTE_ID) {
      uses.set(route.id, { role: "membership", moves: t.baseMoves });
    } else {
      uses.set(route.id, {
        role: t.membership.has(route.id) ? "membership" : "value",
      });
    }
  }
  return uses;
}

/**
 * Compile a grouping spec into push `defineResource` opts carrying its `reach`
 * plan. `Row` is the caller's group row (`{ value, count }`), stated once at the
 * select. Misuse (a view `from`) throws here, at module eval.
 */
export function compileGroupsQuery<
  Row extends { value: unknown; count: number },
  P extends ResourceParams,
>(key: string, spec: GroupsQuerySpec<P>): CompiledGroups<Row, P> {
  return compileArmGroups<Row, P>([
    planGroupArm<Row, P>(`groupsQuery("${key}")`, spec),
  ]);
}
