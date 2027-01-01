/**
 * The boot's reconciliation of stored trigger bindings with the code, against
 * a real Postgres: what it writes, what it reports, and that it never sends a
 * statement per trigger table. Runs on the plugin's own worktree database, in
 * a transaction of TEMP tables that is rolled back, with a registry holding
 * only this suite's events.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { eq, sql } from "drizzle-orm";
import { text } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  collectContributions,
  serverErrorSink,
  sinkHandler,
  type SchemaOwner,
  type ServerErrorReport,
} from "@plugins/framework/plugins/server-core/core";
import { clearCollectedContributions } from "@plugins/framework/plugins/server-core/core/testing";
import { DatabaseDriver, db, type DbExecutor } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { defineTriggerEvent } from "./event";
import { triggerTableRegistry } from "./registry";
import { reconcileTriggers, Trigger } from "./trigger-contributions";
import { readTriggerTables, writeTriggerTables } from "./trigger-tables";

const OWNER = {} as unknown as SchemaOwner;

const job = (name: string) =>
  defineJob({
    name,
    description: "Target of the trigger reconciliation suite.",
    hold: "instant",
    input: z.object({ n: z.number().optional() }),
    event: z.unknown(),
    dedup: "none",
    run: () => {},
  });
const bound = job("events-test.reconcile-bound");
const runtime = job("events-test.reconcile-runtime");

const filtered = defineTriggerEvent<{ page: string; kind: string }>({
  name: "events_test.reconcile_filtered",
  filters: {
    page: text("page_id"),
    kind: text("kind"),
  },
});
const plain = defineTriggerEvent<{ page: string }>({
  name: "events_test.reconcile_plain",
  filters: {},
});

const filed: ServerErrorReport[] = [];
const handler = sinkHandler(serverErrorSink, () => (r: ServerErrorReport) => {
  filed.push(r);
});
let outerRegistry: [string, Parameters<typeof triggerTableRegistry.set>[1]][];

beforeAll(async () => {
  await DatabaseDriver.get().ready({ serving: false });
  outerRegistry = [...triggerTableRegistry];
  triggerTableRegistry.clear();
  await filtered.event.register();
  await plain.event.register();
  await bound.register();
  await runtime.register();
  handler.attach();
});
beforeEach(() => {
  filed.length = 0;
});
afterAll(() => {
  handler.detach();
  clearCollectedContributions();
  triggerTableRegistry.clear();
  for (const [name, table] of outerRegistry) {
    triggerTableRegistry.set(name, table);
  }
});

class Rollback extends Error {}

/** Run `fn` on TEMP trigger tables; `sent` counts the statements it sends. */
async function withTables(
  fn: (exec: DbExecutor, sent: () => number) => Promise<void>,
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const base = `id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_name text NOT NULL,
        job_with jsonb NOT NULL, enabled boolean NOT NULL DEFAULT true,
        one_shot boolean NOT NULL DEFAULT true, declared boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now()`;
      await tx.execute(
        sql.raw(
          `CREATE TEMP TABLE events_test_reconcile_filtered_triggers (${base}, page_id text, kind text)`,
        ),
      );
      await tx.execute(
        sql.raw(
          `CREATE TEMP TABLE events_test_reconcile_plain_triggers (${base})`,
        ),
      );
      let n = 0;
      const counted = new Proxy(tx, {
        get(target, key) {
          const value: unknown = Reflect.get(target, key, target);
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            n++;
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
      await fn(counted, () => n);
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

const declare = (...triggers: ReturnType<typeof Trigger>[]) =>
  collectContributions([{ id: "events-test", contributions: triggers }]);
const onFiltered = () =>
  Trigger({
    on: filtered.event.where({ page: "page-1" }),
    do: bound,
    with: { n: 1 },
    oneShot: false,
  });
const onPlain = () =>
  Trigger({ on: plain.event, do: bound, with: {}, oneShot: false });

async function stored(exec: DbExecutor) {
  return (await readTriggerTables(exec)).flatMap(({ eventName, rows }) =>
    rows.map((r) => ({ eventName, ...r }) as Record<string, unknown>),
  );
}

describe("reconcileTriggers", () => {
  test("writes the declared rows, then a boot of unchanged code sends one read and keeps them", async () => {
    await withTables(async (exec, sent) => {
      declare(onFiltered(), onPlain());
      await reconcileTriggers(OWNER, undefined, exec);
      const first = await stored(exec);
      expect(
        first.find((r) => r.eventName === filtered.event.name),
      ).toMatchObject({
        jobName: bound.name,
        jobWith: { n: 1 },
        enabled: true,
        oneShot: false,
        declared: true,
        page: "page-1",
        kind: null,
      });
      // The one-statement read decodes each row as drizzle's own select does.
      for (const { table, rows } of await readTriggerTables(exec)) {
        expect(rows).toEqual(await exec.select().from(table));
      }
      expect(first).toHaveLength(2);

      const before = sent();
      await reconcileTriggers(OWNER, undefined, exec);
      expect(sent() - before).toBe(1);
      expect(await stored(exec)).toEqual(first);
      expect(filed).toEqual([]);
    });
  });

  test("sweeps the bindings of a job that is gone from every table in one statement, and reports them", async () => {
    await withTables(async (exec, sent) => {
      declare(onPlain());
      await reconcileTriggers(OWNER, undefined, exec);
      const binding = (jobName: string) => ({ jobName, jobWith: {} });
      await exec
        .insert(filtered.table)
        .values([binding("gone.job"), binding(runtime.name)]);
      await exec.insert(plain.table).values(binding("gone.job"));

      const before = sent();
      await reconcileTriggers(OWNER, undefined, exec);
      expect(sent() - before).toBe(2);
      expect((await stored(exec)).map((r) => r.jobName).sort()).toEqual(
        [bound.name, runtime.name].sort(),
      );
      expect(filed.map((r) => [r.errorType, r.message])).toEqual([
        [
          "DanglingTriggers",
          "[events] swept 2 dangling trigger(s) targeting unregistered job(s): gone.job",
        ],
      ]);
    });
  });

  test("a declared row whose contribution is gone is the code's change: deleted, not reported", async () => {
    await withTables(async (exec) => {
      await exec.insert(plain.table).values({
        jobName: "renamed.job",
        jobWith: {},
        declared: true,
      } as {
        jobName: string;
      });
      declare(onPlain());
      await reconcileTriggers(OWNER, undefined, exec);
      expect((await stored(exec)).map((r) => r.jobName)).toEqual([bound.name]);
      expect(filed).toEqual([]);
    });
  });

  test("a contribution naming a job nobody registered is swept and reported", async () => {
    await withTables(async (exec) => {
      declare(
        Trigger({
          on: plain.event,
          do: job("events-test.never-registered"),
          with: {},
        }),
      );
      await reconcileTriggers(OWNER, undefined, exec);
      expect(await stored(exec)).toEqual([]);
      expect(filed.map((r) => r.errorType)).toEqual(["DanglingTriggers"]);
    });
  });

  test("one write over every table touches only the matching rows", async () => {
    await withTables(async (exec, sent) => {
      declare(onFiltered(), onPlain());
      await reconcileTriggers(OWNER, undefined, exec);
      const [target, other] = await stored(exec);
      const before = sent();
      await writeTriggerTables(
        (table, c) => db.delete(table).where(eq(c.id, target!.id)),
        exec,
      );
      expect(sent() - before).toBe(1);
      expect(await stored(exec)).toEqual([other!]);
    });
  });
});
