/**
 * What the engine does with an INCOMPLETE read, through the real `runSource`
 * over a throwaway database standing in for the app's `db`: the entries that
 * could not be read are named in the caveats, no event is marked as gone, and
 * the run is not cached.
 *
 * Requires the running embedded cluster — `./equin build` first.
 */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { eq } from "drizzle-orm";
import {
  DatabaseDriver,
  type DatabaseDriverImpl,
  type Db,
} from "@plugins/database/server";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { withHostServices } from "@plugins/framework/plugins/server-core/core/testing";
import { eventSourceIdKind } from "@plugins/apps/plugins/events/plugins/events-core/core";
import {
  _eventSources,
  defineEventSourceType,
  eventsTable,
  type SourceExtraction,
} from "@plugins/apps/plugins/events/plugins/events-core/server";
import { runSource } from "./run-source";

setDefaultTimeout(120_000);

let t: TestDb;

/** The throwaway as the app's database: `db` forwards every call to it. */
function throwawayDriver(database: Db): DatabaseDriverImpl {
  const unused = (what: string) => () => {
    throw new Error(`[run-source test] ${what} is not used here`);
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

/** What the test source answers next, and the fingerprint its probe reports. */
let answer: SourceExtraction;
let fingerprint = "one";
let extractions = 0;

const TYPE = "test-incomplete-read";

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "events_run_source" });
  await defineEventSourceType<unknown, null>({
    id: TYPE,
    configFields: {},
    probe: () => Promise.resolve({ fingerprint, payload: null }),
    extract: () => {
      extractions++;
      return Promise.resolve(answer);
    },
  }).register();
});

afterAll(async () => {
  await t?.drop();
});

const event = (title: string) => ({
  externalId: title,
  title,
  date: { kind: "once" as const, startsAt: new Date("2027-01-05T20:00:00Z") },
  category: "other" as const,
});

const odd = { label: "Afro · 19:00", problem: "start: missing" };

test("an incomplete read names its odd entries, marks nothing gone, and is read again", async () => {
  const id = eventSourceIdKind.mint();
  await t.db.insert(_eventSources).values({
    id,
    type: TYPE,
    name: "test",
    config: {},
    refresh: "manual",
    enabled: true,
    status: "idle",
  });
  const run = async (next: SourceExtraction) => {
    answer = next;
    await withHostServices(
      [DatabaseDriver.provide(throwawayDriver(t.db as unknown as Db))],
      () =>
        runSource(id, {
          waitFor: () => Promise.resolve(null),
          sleep: () => Promise.resolve(),
        }),
    );
    const [source] = await t.db
      .select()
      .from(_eventSources)
      .where(eq(_eventSources.id, id));
    const rows = await t.db
      .select()
      .from(eventsTable)
      .where(eq(eventsTable.sourceId, id));
    return {
      source: source!,
      live: rows
        .filter((row) => row.disappearedAt === null)
        .map((row) => row.title)
        .sort(),
    };
  };

  // Incomplete: both events are written, the caveat is added to the source's own.
  const first = await run({
    events: [event("A"), event("B")],
    flags: ["its own caveat"],
    unreadable: [odd],
  });
  expect(first.live).toEqual(["A", "B"]);
  expect(first.source.status).toBe("idle");
  expect(first.source.lastFlags).toHaveLength(2);
  expect(first.source.lastFlags[0]).toBe("its own caveat");
  expect(first.source.lastFlags[1]).toContain("Afro · 19:00 (start: missing)");

  // Still incomplete, and B is missing: it may be the unread entry, so it stays.
  // The fingerprint has not moved, and the source is read all the same.
  const second = await run({
    events: [event("A")],
    flags: [],
    unreadable: [odd],
  });
  expect(extractions).toBe(2);
  expect(second.live).toEqual(["A", "B"]);

  // Whole again: now a missing event is gone, and the caveat with it.
  const third = await run({ events: [event("A")], flags: [], unreadable: [] });
  expect(third.live).toEqual(["A"]);
  expect(third.source.lastFlags).toEqual([]);

  // And only a whole read is cached.
  const cached = await run({ events: [], flags: [], unreadable: [] });
  expect(extractions).toBe(3);
  expect(cached.live).toEqual(["A"]);

  // A cached source whose upstream then changes to an incomplete listing.
  fingerprint = "two";
  const later = await run({ events: [], flags: [], unreadable: [odd] });
  expect(later.live).toEqual(["A"]);
  expect(later.source.lastFlags).toHaveLength(1);
});
