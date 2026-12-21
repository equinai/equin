import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import {
  DatabaseDriver,
  type DatabaseDriverImpl,
  type Db,
} from "@plugins/database/server";
import type { TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { withHostServices } from "@plugins/framework/plugins/server-core/core/testing";
import {
  NO_LIST_HEADERS,
  roleMailboxId,
  type MessageFacts,
  type ThreadSummary,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { resortThread, type ResortThreadDeps } from "./resort-thread";

// "Sort again": a thread's received mail dropped back to sorting with
// nothing decided and queued, held mail and a given sort left alone.

setDefaultTimeout(120_000);
let t: TestDb;

function throwawayDriver(database: Db): DatabaseDriverImpl {
  const unused = (what: string) => () => {
    throw new Error(`[mail-sorting resort test] ${what} is not used here`);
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
const inDb = <T>(fn: () => Promise<T>) =>
  withHostServices(
    [DatabaseDriver.provide(throwawayDriver(t.db as unknown as Db))],
    fn,
  );

const INBOX = roleMailboxId("inbox");
const SENT = roleMailboxId("sent");

function msg(
  id: string,
  hour: number,
  over: Partial<MessageFacts> = {},
): MessageFacts {
  return {
    id: id as never,
    date: new Date(Date.UTC(2026, 11, 1, hour)),
    mailboxes: [INBOX],
    unread: false,
    starred: false,
    isDraft: false,
    from: { name: "Shop", address: "news@shop.com" },
    list: NO_LIST_HEADERS,
    ...over,
  };
}
const summaryOf = (id: string, messages: MessageFacts[]): ThreadSummary =>
  ({ id, mailboxes: [INBOX], messages }) as unknown as ThreadSummary;

const THREADS: Record<string, ThreadSummary> = {
  t1: summaryOf("t1", [
    msg("m1", 1),
    msg("m2", 2),
    msg("m3", 3),
    msg("m4", 4),
    msg("m5", 5),
    msg("m-sent", 6, { mailboxes: [SENT] }),
  ]),
  t2: summaryOf("t2", [msg("s1", 1, { mailboxes: [SENT] })]),
};

const row = (
  message: string,
  state: string,
  by: string | null,
  rule: string | null,
) =>
  t.db.execute(sql`
    insert into mail_message_sorts
      (account_id, message_id, thread_id, state, bundle, needs, by, rule, sender_key, sorted_at, attempts, error, failure)
    values ('acc', ${message}, 't1', ${state}, 'promotional', false, ${by}, ${rule},
      'from:news@shop.com', now(), ${state === "failed" ? 2 : 0},
      ${state === "failed" ? "bad answer" : null}, ${state === "failed" ? "output" : null})`);

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "mail_sorting_resort_test" });
  await row("m1", "sorted", "user", "user");
  await row("m2", "sorted", "rule", "github");
  await row("m3", "failed", null, null);
  await row("m4", "held", null, null);
  await row("m5", "sorted", "given", null);
});
afterAll(async () => {
  await t.drop();
});

function deps(log: {
  changed: string[];
  queued: number;
  requeued: string[];
}): ResortThreadDeps {
  return {
    enabled: () => true,
    summary: async (id) => ({ accountId: "acc", summary: THREADS[id]! }),
    changed: (ids) => log.changed.push(...ids),
    queued: () => (log.queued += 1),
    requeue: async (_account, summaries) => {
      log.requeued.push(...summaries.map((s) => s.id as string));
      return 2;
    },
  };
}

describe("resortThread", () => {
  test("drops the thread's sorts back to sorting with nothing decided; held and given ones stay", async () => {
    const log = {
      changed: [] as string[],
      queued: 0,
      requeued: [] as string[],
    };
    expect(await inDb(() => resortThread("t1", deps(log)))).toBe(2);
    const rows = Object.fromEntries(
      (
        await t.db.execute(
          sql`select message_id, state, bundle, by, rule, attempts, error, failure from mail_message_sorts order by message_id`,
        )
      ).rows.map((r) => [
        r.message_id,
        `${r.state}/${r.bundle}/${r.by}/${r.rule}/${r.attempts}/${r.error}/${r.failure}`,
      ]),
    );
    expect(rows).toEqual({
      m1: "sorting/null/null/null/0/null/null",
      m2: "sorting/null/null/null/0/null/null",
      m3: "sorting/null/null/null/0/null/null",
      m4: "held/promotional/null/null/0/null/null",
      m5: "sorted/promotional/given/null/0/null/null",
    });
    expect(log).toEqual({ changed: ["t1"], queued: 1, requeued: ["t1"] });
  });

  test("a thread with no received mail is refused", async () => {
    const log = {
      changed: [] as string[],
      queued: 0,
      requeued: [] as string[],
    };
    await expect(inDb(() => resortThread("t2", deps(log)))).rejects.toThrow(
      "no received mail",
    );
  });

  test("refused while sorting is off", async () => {
    const log = {
      changed: [] as string[],
      queued: 0,
      requeued: [] as string[],
    };
    await expect(
      inDb(() => resortThread("t1", { ...deps(log), enabled: () => false })),
    ).rejects.toThrow("Mail sorting is off");
  });
});
