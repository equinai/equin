/**
 * Runtime oracle for a follow of a JOINED collection, through the REAL feed:
 * a lookup-only `:rows` collection over conversations with their attempt
 * joined (a required lookup — a `reverse` route on the attempt's pk, the
 * shape of tasks-core's `conversationWorkspaces`), and a value following one
 * conversation's row by id.
 *
 * A follow by `{ ids }` keeps the join's reverse map, bounded by the tuple's
 * ids (query-resource's `followRead`, `FollowReverseRoute`): a write to an
 * attempt reaches only the followers of that attempt's conversations —
 * resolved after the change, before they recompute (resource-runtime's
 * `resolveFollowReach`). Before, every write to a gated attempt column (every
 * agent spawn's checkout path and `files_pending`) recomputed every follower
 * of every conversation (report-1797601200-yc63gx). Pinned, per statement:
 *
 * - a column of the attempt no collection reads: 0 loads (the gate);
 * - another attempt's checkout path, its conversation unfollowed: 0 loads;
 * - an attempt's checkout path: exactly its conversations' followers, each
 *   recomputed on FRESH rows (its held follow read dropped) — never a
 *   follower of another attempt's conversation.
 *
 * Requires a running Postgres cluster (started by ./equin build).
 * Run: `./equin test plugins/network/plugins/live`.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { z } from "zod";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { nullable } from "@plugins/fields/core";
import { entityRef } from "@plugins/infra/plugins/entities/core";
import { defineEntity } from "@plugins/infra/plugins/entities/server";
import {
  createTestDb,
  type TestDb,
} from "@plugins/database/plugins/db-test-fixture/server/testing";
import { quotedRelationsIn } from "@plugins/database/server";
import {
  routeChange,
  type FeedChange,
} from "@plugins/network/plugins/live/plugins/change-feed/server";
import {
  createChangeFeedListener,
  rebuildTriggers,
} from "@plugins/network/plugins/live/plugins/change-feed/server/testing";
import {
  notificationsWsHandler,
  routedTableRequirements,
  setRelationBases,
  setWatermarkSource,
} from "@plugins/framework/plugins/server-core/core";
import { clearRelationBases } from "@plugins/framework/plugins/server-core/core/testing";
// Installs the profiler a server boots with: the ambient loader entry every
// loader runs in, and its read-set handed to the runtime's drift guard.
import "@plugins/infra/plugins/runtime-profiler/server";
import { recordReadTables } from "@plugins/infra/plugins/runtime-profiler/core";
import { snapshotWatermark } from "@plugins/database/server/testing";
import type { LookupJoin } from "@plugins/network/plugins/live/plugins/query-resource/core";
import type { QueryDb } from "@plugins/network/plugins/live/plugins/query-resource/server";
import { liveCollection, liveValue } from "@plugins/network/plugins/live/core";
import { serveCollection } from "./serve-collection";
import { serveValue } from "./serve-value";

const CONVS = "folj_conversations";
const ATTEMPTS = "folj_attempts";
const P = "test.live.follows-join-oracle";

const attemptsRef = entityRef(ATTEMPTS, {
  id: textField({ label: "Id", filterable: false }),
  worktreePath: nullable(textField({ label: "Path", filterable: false })),
  note: nullable(textField({ label: "Note", filterable: false })),
});
const attemptsEntity = defineEntity(attemptsRef, { primaryKey: "id" });
const attempts = attemptsEntity.table;

const convsRef = entityRef(CONVS, {
  id: textField({ label: "Id", filterable: false }),
  attemptId: textField({ label: "Attempt", filterable: false }),
});
const convsEntity = defineEntity(convsRef, { primaryKey: "id" });
const convs = convsEntity.table;

const attemptJoin = {
  kind: "lookup",
  alias: "attempt",
  table: attempts,
  pk: attempts.id,
  on: { from: "base", col: convs.attemptId },
  required: true,
} as const satisfies LookupJoin<"attempt", typeof attempts>;

// A conversation's checkout: its attempt's `worktree_path` (`note` is no
// collection's — a write of it alone is gated out).
const convWorkspace = liveCollection(`${P}.conv-workspace`, {
  from: convsRef,
  carry: {
    pick: ["id", "attemptId"],
    fields: {
      worktreePath: nullable(textField({ label: "Path", filterable: false })),
    },
  },
  baseExposures: false,
  id: "id",
});

const PathOf = z.object({ path: z.string().nullable() });
const pathOf = liveValue(`${P}.path-of`, { schema: PathOf, params: ["conv"] });

let testDb: TestDb;
let client: Client;
let db: NodePgDatabase;
let listener: ReturnType<typeof createChangeFeedListener>;
const routed: FeedChange[] = [];
/** Each follower load, as `path-of/<conv>`. */
const loads: string[] = [];
const frames: {
  kind: string;
  key?: string;
  params?: Record<string, string>;
  value?: unknown;
}[] = [];

const handler = notificationsWsHandler as unknown as {
  open(ws: unknown): void;
  message(ws: unknown, raw: string): void;
  close(ws: unknown, code: number, reason: string): void;
};
const ws = {
  send(raw: string) {
    const frame = JSON.parse(raw) as (typeof frames)[number];
    if (frame.kind !== "ping") frames.push(frame);
  },
};

async function until(cond: () => boolean, what: () => string): Promise<void> {
  const deadline = Date.now() + 8000;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what()}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Wait until the feed delivered a change on `table` past `from`, then until nothing moves. */
async function settled(table: string, from: number): Promise<void> {
  await until(
    () => routed.slice(from).some((c) => c.table === table),
    () => `a change on ${table}`,
  );
  const deadline = Date.now() + 8000;
  for (;;) {
    const at = [loads.length, frames.length];
    await new Promise((r) => setTimeout(r, 200));
    if (loads.length === at[0] && frames.length === at[1]) return;
    if (Date.now() > deadline) throw new Error("the runtime never went quiet");
  }
}

async function subscribe(key: string, params: Record<string, string>) {
  const from = frames.length;
  handler.message(ws, JSON.stringify({ op: "sub", key, params }));
  await until(
    () =>
      frames
        .slice(from)
        .some(
          (f) =>
            (f.kind === "sub-ack" || f.kind === "sub-error") &&
            f.key === key &&
            JSON.stringify(f.params) === JSON.stringify(params),
        ),
    () => `sub-ack ${key} ${JSON.stringify(params)}`,
  );
}

/** The latest value a tuple was sent. */
function latest(key: string, params: Record<string, string>): unknown {
  const p = JSON.stringify(params);
  return frames
    .filter(
      (f) =>
        f.key === key &&
        JSON.stringify(f.params) === p &&
        (f.kind === "sub-ack" || f.kind === "update"),
    )
    .at(-1)?.value;
}

/** Run one statement on `table`; the follower loads it cost. */
async function step(table: string, statement: string): Promise<string[]> {
  const at = { loads: loads.length, routed: routed.length };
  await db.execute(sql.raw(statement));
  await settled(table, at.routed);
  return loads.slice(at.loads).sort();
}

beforeAll(async () => {
  setRelationBases((r) => [r]);
  testDb = await createTestDb({ prefix: "live_follows_join_oracle" });
  client = new Client({ connectionString: testDb.connectionString });
  await client.connect();
  const query = client.query.bind(client) as (...args: unknown[]) => unknown;
  (client as unknown as { query: (...args: unknown[]) => unknown }).query = (
    ...args: unknown[]
  ) => {
    const text =
      typeof args[0] === "string"
        ? args[0]
        : ((args[0] as { text?: string }).text ?? "");
    recordReadTables(quotedRelationsIn(text));
    return query(...args);
  };
  db = drizzle(client);
  setWatermarkSource(() => snapshotWatermark(db));
  await db.execute(
    sql.raw(
      `CREATE TABLE ${ATTEMPTS} (id text PRIMARY KEY, worktree_path text, note text);
       CREATE TABLE ${CONVS} (id text PRIMARY KEY, attempt_id text NOT NULL REFERENCES ${ATTEMPTS}(id));`,
    ),
  );
  const workspaceServed = serveCollection(convWorkspace, {
    from: convsEntity,
    joins: [attemptJoin] as const,
    columns: { worktreePath: (j) => j.attempt.worktreePath },
    db: db as unknown as QueryDb,
  });
  serveValue(pathOf, {
    source: "db",
    follows: (follow) => ({
      ws: follow(workspaceServed, ({ conv }) => ({ ids: [conv] })),
    }),
    loader: ({ conv }, { followed }) => {
      loads.push(`path-of/${conv}`);
      return { path: followed.ws[0]?.worktreePath ?? null };
    },
  });
  await rebuildTriggers(
    testDb.db,
    { feedExempt: new Set(), optedOut: new Set(), produced: new Set() },
    routedTableRequirements(),
  );
  listener = createChangeFeedListener({
    connectionString: () => testDb.connectionString,
    route: (change) => {
      routed.push(change);
      routeChange(change);
    },
    coveredTables: () => [CONVS, ATTEMPTS],
    livenessIntervalMs: 60_000,
  });
  listener.start();
  const deadline = Date.now() + 8000;
  for (;;) {
    const res = await testDb.db.execute(
      sql`SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database()
            AND query LIKE 'LISTEN live_state%'
            AND pid <> pg_backend_pid()`,
    );
    if (res.rows.length > 0) break;
    if (Date.now() > deadline) throw new Error("timed out waiting for LISTEN");
    await new Promise((r) => setTimeout(r, 20));
  }
  handler.open(ws);
}, 30_000);

afterAll(async () => {
  clearRelationBases();
  setWatermarkSource(null);
  handler.close(ws, 1000, "test");
  await listener?.stop();
  await client?.end();
  await testDb?.drop();
});

describe("follows of a joined collection — runtime oracle over the real feed", () => {
  test("an attempt write reaches only its own conversations' followers, on fresh rows", async () => {
    const seedAttempts = routed.length;
    await db.execute(
      sql.raw(
        `INSERT INTO ${ATTEMPTS} VALUES ('a1', '/p1', null), ('a2', '/p2', null), ('a9', '/p9', null)`,
      ),
    );
    await settled(ATTEMPTS, seedAttempts);
    const seedConvs = routed.length;
    await db.execute(
      sql.raw(
        `INSERT INTO ${CONVS} VALUES ('c1', 'a1'), ('c2', 'a1'), ('c3', 'a2'), ('c9', 'a9')`,
      ),
    );
    await settled(CONVS, seedConvs);
    for (const conv of ["c1", "c2", "c3"]) {
      await subscribe(pathOf.key, { conv });
    }
    expect(latest(pathOf.key, { conv: "c3" })).toEqual({ path: "/p2" });

    // A column no collection reads: gated out.
    expect(
      await step(ATTEMPTS, `UPDATE ${ATTEMPTS} SET note = 'x' WHERE id = 'a1'`),
    ).toEqual([]);
    // An attempt whose only conversation nobody follows: resolved, no load.
    expect(
      await step(
        ATTEMPTS,
        `UPDATE ${ATTEMPTS} SET worktree_path = '/p9b' WHERE id = 'a9'`,
      ),
    ).toEqual([]);
    // a2's checkout: c3's follower alone, recomputed on its fresh row.
    expect(
      await step(
        ATTEMPTS,
        `UPDATE ${ATTEMPTS} SET worktree_path = '/p2b' WHERE id = 'a2'`,
      ),
    ).toEqual(["path-of/c3"]);
    expect(latest(pathOf.key, { conv: "c3" })).toEqual({ path: "/p2b" });
    // a1's checkout: both its conversations, never c3.
    expect(
      await step(
        ATTEMPTS,
        `UPDATE ${ATTEMPTS} SET worktree_path = '/p1b' WHERE id = 'a1'`,
      ),
    ).toEqual(["path-of/c1", "path-of/c2"]);
    expect(latest(pathOf.key, { conv: "c1" })).toEqual({ path: "/p1b" });
    expect(latest(pathOf.key, { conv: "c2" })).toEqual({ path: "/p1b" });
    // A conversation moved to another attempt: its own follower (base route).
    expect(
      await step(
        CONVS,
        `UPDATE ${CONVS} SET attempt_id = 'a2' WHERE id = 'c2'`,
      ),
    ).toEqual(["path-of/c2"]);
    expect(latest(pathOf.key, { conv: "c2" })).toEqual({ path: "/p2b" });
    // …and now follows a2: a2's write reaches it, a1's no longer does.
    expect(
      await step(
        ATTEMPTS,
        `UPDATE ${ATTEMPTS} SET worktree_path = '/p2c' WHERE id = 'a2'`,
      ),
    ).toEqual(["path-of/c2", "path-of/c3"]);
    expect(
      await step(
        ATTEMPTS,
        `UPDATE ${ATTEMPTS} SET worktree_path = '/p1c' WHERE id = 'a1'`,
      ),
    ).toEqual(["path-of/c1"]);
  }, 60_000);
});
