/**
 * The resume turn is the app's word, never the person's — through the real
 * `resumeStopped`, over a throwaway database standing in for the app's `db`.
 *
 * The bug this pins (2026-12-23): it was recorded as a `turn`, the kind of a
 * message a person wrote, so a quote of "Quota is back…" passed as the user's
 * words (`findUserTurnSaying`) and the resume read as the user having just
 * spoken (`latestPersonTurnAt`).
 *
 * The conversation is `starting`, so its turn is held and no agent is touched.
 *
 * Requires the running embedded cluster — `./equin build` first.
 */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { sql } from "drizzle-orm";
import {
  DatabaseDriver,
  type DatabaseDriverImpl,
  type Db,
} from "@plugins/database/server";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { withHostServices } from "@plugins/framework/plugins/server-core/core/testing";
import { taskDerivedLayer } from "@plugins/tasks/plugins/tasks-core/server/testing";
import { FALLBACK_MODEL } from "@plugins/conversations/plugins/model-provider/core";
import { findUserTurnSaying } from "@plugins/conversations/plugins/turn-ledger/core";
import {
  citableTurns,
  latestPersonTurnAt,
} from "@plugins/conversations/plugins/turn-ledger/server";
import { resumeTurnText } from "../../core";
import { resumeStopped } from "./resume-stopped";

let t: TestDb;

// Provisioning a throwaway DB and running the full migration chain overruns
// bun's 5s default.
setDefaultTimeout(120_000);

/** The throwaway as the app's database: `db` forwards every call to it. */
function throwawayDriver(database: Db): DatabaseDriverImpl {
  const unused = (what: string) => () => {
    throw new Error(`[resume-stopped test] ${what} is not used here`);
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
    prefix: "resume_stopped_test",
    derived: taskDerivedLayer,
  });
});

afterAll(async () => {
  await t.drop();
});

async function seedConversation(
  name: string,
  status: "starting" | "done",
): Promise<string> {
  const task = `task-resume-${name}`;
  const attempt = `att-resume-${name}`;
  const conv = `conv-resume-${name}`;
  await t.db.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, rank, mandate_ref, author_kind)
    VALUES (${task}, ${task}, 'stopped', ${`a${name}`}, 'interactive', 'human')
  `);
  await t.db.execute(sql`
    INSERT INTO attempts (id, task_id, worktree_path)
    VALUES (${attempt}, ${task}, ${`/tmp/${attempt}`})
  `);
  await t.db.execute(sql`
    INSERT INTO conversations (id, attempt_id, status, runtime, model, launch_cause)
    VALUES (${conv}, ${attempt}, ${status}, 'sdk', ${FALLBACK_MODEL}, 'direct')
  `);
  return conv;
}

const withThrowaway = <T>(fn: () => Promise<T>): Promise<T> =>
  withHostServices(
    [DatabaseDriver.provide(throwawayDriver(t.db as unknown as Db))],
    fn,
  );

test("a resume is an event turn: not the person's words, nor them speaking", async () => {
  await withThrowaway(async () => {
    const conv = await seedConversation("starting", "starting");
    expect(await resumeStopped([conv])).toEqual([
      { id: conv, kind: "resumed" },
    ]);
    const text = resumeTurnText(null);
    const { rows } = await t.db.execute(
      sql`SELECT kind, text, state FROM conversation_turns WHERE conversation_id = ${conv}`,
    );
    expect(rows).toEqual([{ kind: "event", text, state: "held" }]);
    expect(await latestPersonTurnAt(conv)).toBeNull();
    // As the agent took it — the only state a quote is looked up in.
    await t.db.execute(
      sql`UPDATE conversation_turns SET state = 'accepted' WHERE conversation_id = ${conv}`,
    );
    expect(findUserTurnSaying(await citableTurns(conv), text)).toBeNull();
  });
});

test("a conversation that closed since is not reopened", async () => {
  await withThrowaway(async () => {
    const conv = await seedConversation("done", "done");
    expect(await resumeStopped([conv])).toEqual([{ id: conv, kind: "closed" }]);
  });
});
