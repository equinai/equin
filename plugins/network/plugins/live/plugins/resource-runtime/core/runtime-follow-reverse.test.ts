/**
 * Follow reverse routes (`FollowReverseRoute`): a follow of a collection whose
 * lookup join routes its far side by `reverse` keeps that map, and each
 * follower tuple's use names its hosts (`TupleUse.hosts`). Pinned here:
 *
 * - a write to a looked-up row is resolved once per change, shared by every
 *   follower tuple, and reaches only the tuples whose hosts it serves;
 * - a miss loads nothing and owes its writer only an ack (`followReverseSkips`);
 * - a transaction's ack waits for its resolve: another change of the same
 *   transaction that reached the tuple acks nothing until the resolve settles;
 * - an over-cap or failed answer reaches every tuple.
 */

import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  mintReachPlan,
  type TableChange,
  type TupleUse,
} from "@plugins/network/plugins/live/plugins/resource-runtime/plugins/routing/core";
import { createHarness, tick, type Harness } from "./test-support";
import type { ResourceParams } from "./runtime";

const settle = async () => {
  for (let i = 0; i < 4; i++) await tick();
};

const via = { name: "ws", collection: "conv-ws:rows" };

/**
 * One follow `ws` of a conversation's workspace row: its base on
 * `conversations` (matched on `id`), its attempt joined by a lookup whose
 * changes resolve through `hostsOf` (attempt id → conversation ids).
 */
function follower(
  h: Harness,
  hostsOf: (
    changed: readonly string[],
  ) => Promise<readonly string[] | "over-cap">,
) {
  const resolves: string[][] = [];
  const loads: string[] = [];
  const plan = mintReachPlan<ResourceParams>({
    routes: [
      {
        id: "ws:base",
        table: "conversations",
        map: { kind: "full", reason: "a follow re-reads its follower whole" },
        columns: ["attempt_id", "id"],
        match: ["id"],
        via,
      },
      {
        id: "ws:attempt",
        table: "attempts",
        map: {
          kind: "reverse",
          resolve: async (changed) => {
            resolves.push([...changed]);
            return hostsOf(changed);
          },
        },
        columns: ["id", "worktree_path"],
        via,
      },
    ],
    usesOf: (p) => {
      const ids = new Set([p.conv!]);
      return new Map<string, TupleUse>([
        ["ws:base", { role: "membership", match: { id: ids } }],
        ["ws:attempt", { role: "membership", hosts: ids }],
      ]);
    },
  });
  h.runtime.defineExternalResource(
    {
      key: "follower",
      schema: z.object({ conv: z.string() }),
      validateParams: () => {},
    },
    {
      mode: "push",
      loader: async (p: ResourceParams) => {
        loads.push(p.conv!);
        return { conv: p.conv! };
      },
      reach: plan,
    },
  );
  return { resolves, loads };
}

const change = (table: string, ids: string[], xid?: string): TableChange => ({
  source: "feed",
  table,
  op: "U",
  ids,
  keys: { id: ids },
  unchanged: [],
  ...(xid !== undefined ? { xid } : {}),
});

async function skipsOf(h: Harness): Promise<number> {
  const res = await h.runtime.handleResourceHttp(
    new Request("http://localhost/api/resources/_debug"),
    { key: "_debug" },
  );
  const body = (await res.json()) as {
    resources: { key: string; followReverseSkips: number }[];
  };
  return body.resources.find((r) => r.key === "follower")!.followReverseSkips;
}

describe("follow reverse routes", () => {
  test("a looked-up row's write reaches only the tuples it serves, resolved once", async () => {
    const h = createHarness();
    const f = follower(h, async () => ["c1"]);
    await h.subscribe("follower", { conv: "c1" });
    await h.subscribe("follower", { conv: "c2" });
    await h.subscribe("follower", { conv: "c3" });
    f.loads.length = 0;

    h.runtime.routeTableChange(change("attempts", ["a1"]));
    await settle();
    expect(f.resolves).toEqual([["a1"]]);
    expect(f.loads).toEqual(["c1"]);
    expect(await skipsOf(h)).toBe(2);
  });

  test("a miss loads nothing and owes its writer an ack", async () => {
    const h = createHarness();
    const f = follower(h, async () => ["c9"]);
    await h.subscribe("follower", { conv: "c1" }, { acks: true });
    f.loads.length = 0;

    h.runtime.routeTableChange(change("attempts", ["a9"], "900"));
    await settle();
    expect(f.loads).toEqual([]);
    expect(h.pushesFor("follower").map((x) => [x.kind, x.ackTx])).toEqual([
      ["ack", ["900"]],
    ]);
  });

  test("a transaction's ack waits for its resolve, whatever else of it reached the tuple", async () => {
    const h = createHarness();
    let answer!: (ids: readonly string[]) => void;
    const f = follower(
      h,
      () =>
        new Promise((res) => {
          answer = res;
        }),
    );
    await h.subscribe("follower", { conv: "c1" }, { acks: true });
    f.loads.length = 0;

    // One transaction: its attempt write (to resolve) and a write to another
    // conversation (no match for c1: an ack-only skip).
    h.runtime.routeTableChange(change("attempts", ["a1"], "901"));
    h.runtime.routeTableChange(change("conversations", ["c2"], "901"));
    await settle();
    expect(h.pushesFor("follower")).toEqual([]);

    // The attempt serves c1: the recompute runs, and only then is the
    // transaction acked (its value unchanged here, so the ack alone — D8).
    answer(["c1"]);
    await settle();
    expect(f.loads).toEqual(["c1"]);
    expect(h.pushesFor("follower").map((x) => [x.kind, x.ackTx])).toEqual([
      ["ack", ["901"]],
    ]);
  });

  test("an over-cap answer reaches every tuple", async () => {
    const h = createHarness();
    const f = follower(h, async () => "over-cap");
    await h.subscribe("follower", { conv: "c1" });
    await h.subscribe("follower", { conv: "c2" });
    f.loads.length = 0;

    h.runtime.routeTableChange(change("attempts", ["a1"]));
    await settle();
    expect(f.loads.sort()).toEqual(["c1", "c2"]);
  });
});
