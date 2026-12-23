/**
 * A forked database never runs the agent of a conversation it copied from
 * the database it was forked from — over a throwaway database standing in for
 * a worktree's fork, its fork point set on the one connection the suite uses
 * (a session `SET`, so the leased member's own settings are untouched).
 *
 * The bug this pins (report-1796627527-065iw9, 2026-12-07): opening main's
 * hibernated conversation in a worktree's UI resumed its agent THERE — a
 * second `--resume` of main's session, writing into main's transcript, its
 * MCP server the worktree's backend — and that agent's MCP listen stream held
 * the worktree's backend up for 6 h. Now every resume path refuses a copied
 * row first (`not-own`), before it stops or rewrites anything, and the
 * registered runtime's `create` refuses it as the backstop.
 *
 * Requires the running embedded cluster — `./equin build` first.
 */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import {
  DatabaseDriver,
  type DatabaseDriverImpl,
  type Db,
} from "@plugins/database/server";
import { createDbClient } from "@plugins/database/plugins/connection/server";
import { FORKED_AT_SETTING } from "@plugins/database/plugins/fork-point/core";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { withHostServices } from "@plugins/framework/plugins/server-core/core/testing";
import { taskDerivedLayer } from "@plugins/tasks/plugins/tasks-core/server/testing";
import { FALLBACK_MODEL } from "@plugins/conversations/plugins/model-provider/core";
import { turnIdKind } from "@plugins/conversations/plugins/turn-ledger/core";
import { ensureResumed, ResumeBlockedError } from "./lifecycle";
import { refuseNotOwnCreate, type ConversationRuntime } from "./runtime";
import { submitTurn } from "./turns";

let t: TestDb;
let client: ReturnType<typeof createDbClient>;
let forked: Db;

// Provisioning a throwaway DB and running the full migration chain overruns
// bun's 5s default.
setDefaultTimeout(120_000);

/** The throwaway as the app's database: `db` forwards every call to it. */
function throwawayDriver(database: Db): DatabaseDriverImpl {
  const unused = (what: string) => () => {
    throw new Error(`[resume-not-own test] ${what} is not used here`);
  };
  return {
    db: () => database,
    ready: async () => {},
    warmPool: async () => {},
    bootDdl: unused("bootDdl"),
    listen: unused("listen"),
    holdSchemaGeneration: unused("holdSchemaGeneration"),
    awaitGenerationsGone: unused("awaitGenerationsGone"),
    awaitOlderProcessesGone: unused("awaitOlderProcessesGone"),
    awaitDeploysSettled: unused("awaitDeploysSettled"),
    settleOwnerBoot: unused("settleOwnerBoot"),
    lastOwnerBoot: unused("lastOwnerBoot"),
  };
}

beforeAll(async () => {
  t = await createMigratedTestDb({
    prefix: "resume_not_own_test",
    derived: taskDerivedLayer,
  });
  // One connection, so the session's fork point holds for every statement.
  client = createDbClient({
    name: "events-test",
    connectionString: t.connectionString,
  });
  await client.connect();
  await client.query(
    `SET ${FORKED_AT_SETTING} = '${new Date(Date.now() - 60_000).toISOString()}'`,
  );
  forked = drizzle(client) as unknown as Db;
});

afterAll(async () => {
  await client.end();
  await t.drop();
});

let seq = 0;
/**
 * A conversation row: `copied` is created an hour before the fork point (the
 * fork brought it over), otherwise now (this database's own).
 */
async function seedConversation(opts: {
  copied: boolean;
  status: "waiting" | "gone";
  hibernated?: boolean;
  session?: boolean;
}): Promise<string> {
  const n = ++seq;
  const task = `task-not-own-${n}`;
  const attempt = `att-not-own-${n}`;
  const conv = `conv-not-own-${n}`;
  const createdAt = opts.copied ? sql`now() - interval '1 hour'` : sql`now()`;
  await forked.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, rank, mandate_ref, author_kind)
    VALUES (${task}, ${task}, 'not own', ${`a${n}`}, 'interactive', 'human')
  `);
  await forked.execute(sql`
    INSERT INTO attempts (id, task_id, worktree_path)
    VALUES (${attempt}, ${task}, ${`/tmp/${attempt}`})
  `);
  await forked.execute(sql`
    INSERT INTO conversations (id, attempt_id, status, runtime, model, launch_cause, claude_session_id, hibernated_at, created_at)
    VALUES (${conv}, ${attempt}, ${opts.status}, 'sdk', ${FALLBACK_MODEL}, 'direct',
      ${opts.session ? `00000000-0000-4000-8000-00000000000${n % 10}` : null},
      ${opts.hibernated ? sql`now() - interval '5 minutes'` : null},
      ${createdAt})
  `);
  return conv;
}

const inFork = <T>(fn: () => Promise<T>): Promise<T> =>
  withHostServices([DatabaseDriver.provide(throwawayDriver(forked))], fn);

async function hibernatedAt(id: string): Promise<unknown> {
  const res = await forked.execute<{ hibernated_at: unknown }>(
    sql`SELECT hibernated_at FROM conversations WHERE id = ${id}`,
  );
  return res.rows[0]?.hibernated_at ?? null;
}

test("opening a copied hibernated conversation is refused not-own, the row left as it was", async () => {
  await inFork(async () => {
    const conv = await seedConversation({
      copied: true,
      status: "waiting",
      hibernated: true,
      session: true,
    });
    const before = await hibernatedAt(conv);
    const outcome = await ensureResumed(conv);
    expect(outcome.kind).toBe("blocked");
    expect(outcome.kind === "blocked" && outcome.reason).toBe("not-own");
    expect(await hibernatedAt(conv)).toEqual(before);
  });
});

test("a user's turn to a copied stopped conversation is refused not-own, never resumed", async () => {
  await inFork(async () => {
    const conv = await seedConversation({
      copied: true,
      status: "gone",
      session: true,
    });
    let caught: unknown;
    try {
      await submitTurn(conv, {
        id: turnIdKind.mint(),
        from: "person",
        kind: "turn",
        text: "hi",
        typedText: "hi",
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ResumeBlockedError);
    expect((caught as ResumeBlockedError).reason).toBe("not-own");
  });
});

test("the fork's own conversation passes the ownership check (refused later, for its missing session)", async () => {
  await inFork(async () => {
    const conv = await seedConversation({ copied: false, status: "gone" });
    let caught: unknown;
    try {
      await submitTurn(conv, {
        id: turnIdKind.mint(),
        from: "person",
        kind: "turn",
        text: "hi",
        typedText: "hi",
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ResumeBlockedError);
    expect((caught as ResumeBlockedError).reason).toBe("no-session");
  });
});

test("the registered runtime never starts an agent for a copied conversation", async () => {
  await inFork(async () => {
    const created: string[] = [];
    const runtime = refuseNotOwnCreate({
      id: "sdk",
      async create(id: string) {
        created.push(id);
      },
    } as unknown as ConversationRuntime);
    const copied = await seedConversation({ copied: true, status: "waiting" });
    const own = await seedConversation({ copied: false, status: "waiting" });
    const args = ["/tmp", {}, {}] as unknown as Parameters<
      ConversationRuntime["create"]
    > extends [string, ...infer R]
      ? R
      : never;
    let caught: unknown;
    try {
      await runtime.create(copied, ...args);
    } catch (err) {
      caught = err;
    }
    expect((caught as Error).message).toMatch(
      /copied into this database when it was forked/,
    );
    await runtime.create(own, ...args);
    expect(created).toEqual([own]);
  });
});
