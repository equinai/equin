/**
 * Member-noting reach plans (`ReachPlanInput.members` — a `:groups` tuple
 * noting the host ids it counted through `LoadRun.noteLoaded`). Pinned here:
 *
 * - a value-role change naming no member reaches nothing; one naming a
 *   member recomputes the tuple;
 * - a membership-role change (a `U` moving a `moves` column) naming no
 *   member and no candidate of its table reaches nothing; one naming a
 *   candidate recomputes; a table whose candidates are unknown (`null`)
 *   recomputes on every membership-role change;
 * - an insert recomputes; a delete recomputes only for a member;
 * - a `U` leaving every `moves` column unchanged is value-role;
 * - no note (never noted, a failed load) and a load in flight recompute;
 * - mint refuses a non-full route without `members`, a reverse route, and a
 *   non-full follow route.
 */

import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  mintReachPlan,
  type MemberRoute,
  type TableChange,
  type TupleUse,
} from "@plugins/network/plugins/live/plugins/resource-runtime/plugins/routing/core";
import { createHarness, tick, type Harness } from "./test-support";
import type { ResourceParams } from "./runtime";

const settle = async () => {
  await tick();
  await tick();
};

/** A grouping over `songs` (filtered on `n`) whose value reads `ext`. */
const ROUTES: MemberRoute[] = [
  {
    id: "base",
    table: "songs",
    map: { kind: "identity" },
    columns: ["id", "n", "note"],
  },
  {
    id: "ext",
    table: "ext",
    map: { kind: "alias" },
    columns: ["id", "label"],
  },
];

function memberReach(extRole: "value" | "membership" = "value") {
  return mintReachPlan<ResourceParams>({
    routes: ROUTES,
    members: true,
    usesOf: () =>
      new Map<string, TupleUse>([
        ["base", { role: "membership", moves: ["n"] }],
        ["ext", { role: extRole }],
      ]),
  });
}

interface Noted {
  members: string[];
  candidates?: Record<string, string[] | null>;
}

function grouping(
  h: Harness,
  members: () => Noted | null,
  extRole: "value" | "membership" = "value",
) {
  const loads: number[] = [];
  let gate: Promise<void> | null = null;
  let open: (() => void) | null = null;
  let fail = false;
  h.runtime.defineResource(
    {
      key: "g:groups",
      schema: z.object({ n: z.number() }),
      validateParams: () => {},
    },
    {
      mode: "push",
      loader: async (_p: ResourceParams, _ctx, run) => {
        loads.push(loads.length);
        if (gate !== null) await gate;
        if (fail) throw new Error("load failed");
        const noted = members();
        if (noted !== null)
          run?.noteLoaded({
            members: new Set(noted.members),
            candidates: new Map(
              Object.entries(noted.candidates ?? { songs: noted.members }).map(
                ([t, ids]) => [t, ids === null ? null : new Set(ids)],
              ),
            ),
          });
        return { n: loads.length };
      },
      reach: memberReach(extRole),
    },
  );
  return {
    loads,
    hold() {
      gate = new Promise<void>((res) => (open = res));
    },
    release() {
      gate = null;
      open?.();
    },
    failNext(on: boolean) {
      fail = on;
    },
  };
}

const change = (
  table: string,
  op: "I" | "U" | "D",
  ids: string[],
  unchanged: string[] | null = null,
): TableChange => ({
  source: "feed",
  table,
  op,
  ids,
  keys: null,
  unchanged,
});

async function setup(
  members: () => Noted | null = () => ({
    members: ["s1", "s2"],
    candidates: { songs: ["s1", "s2", "s3"] },
  }),
  extRole: "value" | "membership" = "value",
) {
  const h = createHarness();
  const g = grouping(h, members, extRole);
  await h.subscribe("g:groups", {});
  await settle();
  expect(g.loads.length).toBe(1);
  return { h, g };
}

describe("member-noting reach plans", () => {
  test("a value-role write to a non-member reaches nothing; to a member, recomputes", async () => {
    const { h, g } = await setup();
    h.runtime.routeTableChange(change("ext", "U", ["s9"]));
    await settle();
    expect(g.loads.length).toBe(1);
    h.runtime.routeTableChange(change("ext", "U", ["s2"]));
    await settle();
    expect(g.loads.length).toBe(2);
  });

  test("a base U leaving `n` unchanged is value-role; one moving it recomputes only for a candidate", async () => {
    const { h, g } = await setup();
    h.runtime.routeTableChange(change("songs", "U", ["s2"], ["id", "n"]));
    await settle();
    expect(g.loads.length).toBe(2);
    h.runtime.routeTableChange(change("songs", "U", ["s9"], ["id", "n"]));
    await settle();
    expect(g.loads.length).toBe(2);
    // Moving `n` of a row no other conjunct admits cannot enter it.
    h.runtime.routeTableChange(change("songs", "U", ["s9"], ["id", "note"]));
    await settle();
    expect(g.loads.length).toBe(2);
    // A candidate (not counted yet) may enter.
    h.runtime.routeTableChange(change("songs", "U", ["s3"], ["id", "note"]));
    await settle();
    expect(g.loads.length).toBe(3);
  });

  test("a skipped membership-role write makes its host a candidate of every other table", async () => {
    // `songs` candidates: s3 (other conjuncts hold); `ext` candidates: s4.
    const { h, g } = await setup(
      () => ({
        members: ["s1"],
        candidates: { songs: ["s3"], ext: ["s4"] },
      }),
      "membership",
    );
    // s9 moves its `ext` conjunct: no candidate there, skipped…
    h.runtime.routeTableChange(change("ext", "U", ["s9"]));
    await settle();
    expect(g.loads.length).toBe(1);
    // …but its `songs` conjunct is now judged as moved: s9 may enter.
    h.runtime.routeTableChange(change("songs", "U", ["s9"], ["id", "note"]));
    await settle();
    expect(g.loads.length).toBe(2);
  });

  test("unknown candidates (`null`) recompute on every membership-role change", async () => {
    const { h, g } = await setup(() => ({
      members: ["s1"],
      candidates: { songs: null },
    }));
    h.runtime.routeTableChange(change("songs", "U", ["s9"], ["id", "note"]));
    await settle();
    expect(g.loads.length).toBe(2);
  });

  test("an insert recomputes; a delete recomputes only for a member", async () => {
    const { h, g } = await setup();
    h.runtime.routeTableChange(change("songs", "I", ["s9"]));
    await settle();
    expect(g.loads.length).toBe(2);
    h.runtime.routeTableChange(change("songs", "D", ["s8"]));
    await settle();
    expect(g.loads.length).toBe(2);
    h.runtime.routeTableChange(change("songs", "D", ["s1"]));
    await settle();
    expect(g.loads.length).toBe(3);
  });

  test("a tuple that noted nothing recomputes on every write it reads", async () => {
    const { h, g } = await setup(() => null);
    h.runtime.routeTableChange(change("ext", "U", ["s9"]));
    await settle();
    expect(g.loads.length).toBe(2);
  });

  test("a failed load drops the note: the next value-role write recomputes", async () => {
    const { h, g } = await setup();
    g.failNext(true);
    h.runtime.routeTableChange(change("ext", "U", ["s1"]));
    await settle();
    expect(g.loads.length).toBe(2);
    g.failNext(false);
    h.runtime.routeTableChange(change("ext", "U", ["s9"]));
    await settle();
    expect(g.loads.length).toBe(3);
  });

  test("a write landing while a load is in flight recomputes after it", async () => {
    const { h, g } = await setup();
    g.hold();
    h.runtime.routeTableChange(change("ext", "U", ["s1"]));
    await settle();
    expect(g.loads.length).toBe(2);
    // Non-member, but the running load may have read before this write.
    h.runtime.routeTableChange(change("ext", "U", ["s9"]));
    g.release();
    await settle();
    await settle();
    expect(g.loads.length).toBe(3);
  });

  test("mint refuses a non-full route without `members`, a reverse route, and a non-full follow route", () => {
    const usesOf = () => new Map<string, TupleUse>();
    expect(() =>
      mintReachPlan<ResourceParams>(
        // @ts-expect-error — a non-full route needs `members: true`
        {
          routes: ROUTES,
          usesOf,
        },
      ),
    ).toThrow(/members: true/);
    expect(() =>
      mintReachPlan<ResourceParams>({
        routes: [
          // @ts-expect-error — a reverse map is no member route (nor, with no `via`, a follow's)
          {
            id: "r",
            table: "ext",
            map: { kind: "reverse", resolve: async () => [] },
            columns: ["id"],
          },
        ],
        members: true,
        usesOf,
      }),
    ).toThrow(/reverse/);
    expect(() =>
      mintReachPlan<ResourceParams>({
        routes: [{ ...ROUTES[1]!, via: { name: "f", collection: "c" } }],
        members: true,
        usesOf,
      }),
    ).toThrow(/follow route/);
  });

  test("only a DB-backed non-keyed value takes a member-noting plan", () => {
    const h = createHarness();
    expect(() =>
      h.runtime.defineExternalResource(
        {
          key: "ext:groups",
          schema: z.object({ n: z.number() }),
          validateParams: () => {},
        },
        {
          mode: "push",
          loader: () => ({ n: 0 }),
          reach: memberReach(),
          freshness: { kind: "notified" },
        },
      ),
    ).toThrow(/notes members, but the entry is external/);
  });
});
