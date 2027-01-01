/**
 * The list's SQL on real Postgres: the keyset window paged in both directions
 * at its own cuts over addresses whose instants collide, the derived status,
 * the scope and filters, search, `:rows`, groups and count. Runs on a
 * throwaway database's own `site_subscribers` — in the app the same queries
 * run on site-mirror's copy, whose search_path names the copy's table instead.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  compareGroupValues,
  type Filter,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { siteSubscriberIdKind } from "@plugins/apps/plugins/deploy/plugins/site-subscribers/plugins/intake/core";
import { siteSubscribers } from "@plugins/apps/plugins/deploy/plugins/site-subscribers/plugins/intake/server";
import {
  SUBSCRIBER_STATUSES,
  type SiteSubscriberRow,
  type SubscriberStatus,
} from "../../core/internal/list";
import {
  deploymentOf,
  readListCount,
  readListGroups,
  readListRows,
  readListWindow,
  subscriberIdsByDeployment,
  type WindowQuery,
} from "./reads";

const DEPLOYMENT = "dpl-1-test";
const T = new Date("2026-11-30T10:00:00.000Z");
const at = (ms: number) => new Date(T.getTime() + ms);

let t: TestDb;
// Newest first, ties by id ascending: the order every window is checked against.
let expected: { id: string; createdAt: Date; status: SubscriberStatus }[];

const scope = {
  column: "deploymentId",
  op: "eq",
  operand: DEPLOYMENT,
} as const;
const where = (...more: Filter[]): Filter =>
  more.length === 0 ? scope : { and: [scope, ...more] };

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "site_subscribers_list_test" });
  // Three addresses at one instant (the id breaks the tie), one before, one after.
  const rows = (
    [
      { createdAt: at(0), email: "ada@example.com", status: "subscribed" },
      { createdAt: at(0), email: "bob@example.com", status: "unsubscribed" },
      { createdAt: at(0), email: "bot@example.com", status: "spam" },
      { createdAt: at(-1000), email: "bot2@example.com", status: "spam" },
      { createdAt: at(1000), email: "cy@example.com", status: "subscribed" },
    ] satisfies { createdAt: Date; email: string; status: SubscriberStatus }[]
  ).map((r) => ({
    id: siteSubscriberIdKind.mint(),
    createdAt: r.createdAt,
    email: r.email,
    source: "footer" as const,
    host: "equin.ai",
    page: "/",
    ipHash: "h",
    verdict: r.status === "spam" ? ("spam" as const) : ("accepted" as const),
    spamReason: r.status === "spam" ? ("honeypot" as const) : null,
    unsubscribeToken: "t",
    unsubscribedAt: r.status === "unsubscribed" ? at(5000) : null,
    status: r.status,
  }));
  await t.db
    .insert(siteSubscribers)
    .values(rows.map(({ status: _status, ...r }) => r));
  expected = rows
    .map((r) => ({
      id: r.id as string,
      createdAt: r.createdAt,
      status: r.status,
    }))
    .sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
});

afterAll(async () => {
  await t.drop();
});

const cutOf = (r: SiteSubscriberRow) =>
  [r.createdAt.toISOString(), r.id] as const;

/** Every row, two at a time, each page cut after the last one's key. */
async function pageAll(
  dir: "asc" | "desc",
  w: Filter,
): Promise<SiteSubscriberRow[]> {
  const out: SiteSubscriberRow[] = [];
  for (;;) {
    const q: WindowQuery = {
      limit: 2,
      where: w,
      orderBy: [["createdAt", dir]],
      ...(out.length > 0 ? { after: cutOf(out.at(-1)!) } : {}),
    };
    const page = await readListWindow(t.db, DEPLOYMENT, q);
    out.push(...page);
    if (page.length < 2) return out;
  }
}

describe("the subscribers window", () => {
  test("pages newest first at its own cuts, ties by id", async () => {
    const rows = await pageAll("desc", where());
    expect(rows.map((r) => r.subscriberId)).toEqual(expected.map((e) => e.id));
    expect(rows[0]!.id).toBe(`${DEPLOYMENT}/${expected[0]!.id}`);
    expect(rows[0]!.deploymentId).toBe(DEPLOYMENT);
    expect(rows[0]!.createdAt).toEqual(at(1000));
  });

  test("pages oldest first the same way", async () => {
    const rows = await pageAll("asc", where());
    const asc = [...expected].sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    expect(rows.map((r) => r.subscriberId)).toEqual(asc.map((e) => e.id));
  });

  test("an until cut is inclusive", async () => {
    const all = await pageAll("desc", where());
    const rows = await readListWindow(t.db, DEPLOYMENT, {
      limit: 10,
      where: where(),
      orderBy: [["createdAt", "desc"]],
      after: cutOf(all[0]!),
      until: cutOf(all[2]!),
    });
    expect(rows.map((r) => r.id)).toEqual([all[1]!.id, all[2]!.id]);
  });

  test("derives each row's status and filters on it", async () => {
    const rows = await pageAll("desc", where());
    expect(rows.map((r) => r.status)).toEqual(expected.map((e) => e.status));
    for (const status of SUBSCRIBER_STATUSES) {
      const only = await pageAll(
        "desc",
        where({ column: "status", op: "eq", operand: status }),
      );
      expect(only.map((r) => r.subscriberId)).toEqual(
        expected.filter((e) => e.status === status).map((e) => e.id),
      );
    }
  });

  test("searches the address", async () => {
    const bots = await pageAll(
      "desc",
      where({ column: "email", op: "contains", operand: "bot" }),
    );
    expect(bots.map((r) => r.email).sort()).toEqual([
      "bot2@example.com",
      "bot@example.com",
    ]);
  });

  test("counts and groups", async () => {
    expect(await readListCount(t.db, DEPLOYMENT, where())).toBe(5);
    expect(
      await readListCount(
        t.db,
        DEPLOYMENT,
        where({ column: "status", op: "eq", operand: "subscribed" }),
      ),
    ).toBe(2);
    expect(
      await readListGroups(t.db, DEPLOYMENT, {
        groupBy: "status",
        order: ["count", "desc"],
        limit: 10,
        where: where(),
      }),
    ).toEqual([
      { value: "spam", count: 2 },
      { value: "subscribed", count: 2 },
      { value: "unsubscribed", count: 1 },
    ]);
    expect(
      await readListGroups(t.db, DEPLOYMENT, {
        groupBy: "spamReason",
        order: ["count", "desc"],
        limit: 10,
        where: where(),
      }),
    ).toEqual([
      { value: null, count: 3 },
      { value: "honeypot", count: 2 },
    ]);
    expect(
      await readListGroups(t.db, DEPLOYMENT, {
        groupBy: "createdAt",
        order: ["count", "desc"],
        limit: 1,
        where: where(),
      }),
    ).toEqual([{ value: at(0).toISOString(), count: 3 }]);
    for (const direction of ["asc", "desc"] as const) {
      const groups = await readListGroups(t.db, DEPLOYMENT, {
        groupBy: "spamReason",
        limit: 10,
        order: ["value", direction],
        where: where(),
      });
      expect(groups.length).toBeGreaterThan(1);
      expect(groups).toEqual(
        [...groups].sort((a, b) =>
          compareGroupValues(a.value, b.value, direction),
        ),
      );
    }
  });

  test("reads rows by id, through the composite row id", async () => {
    const ids = [expected[0]!.id, expected[3]!.id].map(
      (id) => `${DEPLOYMENT}/${id}`,
    );
    const byDeployment = subscriberIdsByDeployment(ids);
    expect([...byDeployment.keys()]).toEqual([DEPLOYMENT]);
    const rows = await readListRows(
      t.db,
      DEPLOYMENT,
      byDeployment.get(DEPLOYMENT)!,
    );
    expect(rows.map((r) => r.id).sort()).toEqual([...ids].sort());
  });

  test("a read naming no deployment is refused", () => {
    expect(() => deploymentOf(undefined)).toThrow(/names no deployment/);
    expect(() =>
      deploymentOf({ column: "status", op: "eq", operand: "spam" }),
    ).toThrow(/names no deployment/);
    expect(deploymentOf(where())).toEqual({
      kind: "deployment",
      id: DEPLOYMENT,
    });
    // An always-false filter folds the scope away: it matches nothing.
    expect(deploymentOf({ or: [] })).toEqual({ kind: "none" });
  });
});
