import { test, expect } from "bun:test";
import { inheritedGrant } from "@plugins/infra/plugins/host/plugins/host-admission/server";
import { envEntries } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { withEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core/testing";
import { readDarwinBackground } from "@plugins/packages/plugins/spawn-priority/server";
import { withPoolGrant } from "./grant";

// Nothing here touches the real host `cpu` pool: its result would depend on
// what the rest of the box holds (a build keeps background-lane slots for tens
// of minutes), not on this code. `withPoolGrant` — `withHostGrant`'s body over
// any `acquireShare` — runs against a fake share; the flock acquire itself is
// host-semaphore's to test, on its own throwaway slot dirs. The grant
// arithmetic (concurrency bound, env round-trip, env parsing) is exercised
// through `inheritedGrant`, which is pure in-process.

// A pool whose share is `slots` wide, recording what was asked and released.
function fakePool(slots: number) {
  const calls = {
    max: [] as number[],
    lanes: [] as unknown[],
    capacities: [] as unknown[],
    mins: [] as unknown[],
    released: 0,
  };
  return {
    calls,
    acquireShare: async (
      max: number,
      hooks?: { lane?: unknown; capacity?: unknown; min?: unknown },
    ) => {
      calls.max.push(max);
      calls.mins.push(hooks?.min);
      calls.lanes.push(hooks?.lane);
      calls.capacities.push(hooks?.capacity);
      return {
        slots,
        grow: async () => slots,
        release: async () => {
          calls.released++;
        },
        releaseSlots: () => {},
      };
    },
  };
}

test("withPoolGrant grants the share's units, runs fn and releases the share", async () => {
  const pool = fakePool(2);
  const result = await withPoolGrant(
    pool,
    { lane: "background", priority: "normal", max: 3 },
    async (g) => {
      expect(g.units).toBe(2);
      expect(g.lane).toBe("background");
      return g.run(async (share) => {
        // A run hands its body the units it holds — one, by default — never
        // the whole grant.
        expect(share.env()).toEqual(
          envEntries({ HOST_GRANT: "1", LANE: "background" }),
        );
        return 42;
      });
    },
  );
  expect(result).toBe(42);
  expect(pool.calls.max).toEqual([3]);
  expect(pool.calls.lanes).toEqual(["background"]);
  expect(pool.calls.released).toBe(1);
});

// A share that grows by hand: `free` is how many more slots the pool has free
// right now; `grow` takes up to its max of them, bounded by the capacity.
function growablePool(initial: number) {
  const state = { slots: initial, free: 0, released: false, grows: 0 };
  return {
    state,
    acquireShare: async (max: number) => ({
      get slots() {
        return state.slots;
      },
      grow: async (growMax: number, capacity = Number.POSITIVE_INFINITY) => {
        state.grows++;
        expect(growMax).toBe(max);
        const take = Math.max(
          0,
          Math.min(state.free, Math.min(growMax, capacity) - state.slots),
        );
        state.free -= take;
        state.slots += take;
        return state.slots;
      },
      release: async () => {
        state.released = true;
      },
      releaseSlots: () => {},
    }),
  };
}

// A growth feed the test fires by hand (`withHostGrant`'s follows the fleet).
function handGrowth() {
  const listeners = new Set<(capacity: number) => void>();
  const grown: number[] = [];
  return {
    grown,
    fire: (capacity: number) => {
      for (const l of listeners) l(capacity);
    },
    get following() {
      return listeners.size;
    },
    growth: {
      follow: async (onCapacity: (capacity: number) => void) => {
        listeners.add(onCapacity);
        onCapacity(9);
        return {
          stop: async () => {
            listeners.delete(onCapacity);
          },
        };
      },
      onGrown: async (units: number) => {
        grown.push(units);
      },
    },
  };
}

const settle = () => new Promise<void>((r) => setTimeout(r, 10));

test("a grant whose runs queue grows into slots the pool frees, up to its max", async () => {
  const pool = growablePool(1);
  const feed = handGrowth();
  let running = 0;
  let peak = 0;
  let open!: () => void;
  const gate = new Promise<void>((r) => {
    open = r;
  });
  await withPoolGrant(
    pool,
    { lane: "background", priority: "normal", max: 3, growth: feed.growth },
    async (g) => {
      const runs = Array.from({ length: 6 }, () =>
        g.run(async (share) => {
          expect(share.units).toBe(1);
          running++;
          peak = Math.max(peak, running);
          await gate;
          running--;
        }),
      );
      await settle();
      expect(running).toBe(1);
      // Two slots free up: the next event grows the share into them.
      pool.state.free = 5;
      feed.fire(9);
      await settle();
      expect(g.units).toBe(3);
      expect(running).toBe(3);
      expect(feed.grown).toEqual([3]);
      open();
      await Promise.all(runs);
    },
  );
  expect(peak).toBe(3);
  // Never past the max, the follow stopped, the share released.
  expect(pool.state.slots).toBe(3);
  expect(feed.following).toBe(0);
  expect(pool.state.released).toBe(true);
});

test("a grant with nothing queued never grows, and a share at its max follows nothing", async () => {
  const pool = growablePool(1);
  const feed = handGrowth();
  pool.state.free = 5;
  await withPoolGrant(
    pool,
    { lane: "background", priority: "normal", max: 3, growth: feed.growth },
    async (g) => {
      await g.run(async () => {});
      feed.fire(9);
      await settle();
      expect(g.units).toBe(1);
    },
  );
  expect(pool.state.grows).toBe(0);
  const full = growablePool(3);
  const fullFeed = handGrowth();
  await withPoolGrant(
    full,
    { lane: "background", priority: "normal", max: 3, growth: fullFeed.growth },
    async () => expect(fullFeed.following).toBe(0),
  );
});

test("a growth that fails is thrown once the grant is done", async () => {
  const pool = growablePool(1);
  const feed = handGrowth();
  pool.state.free = 1;
  const failing = {
    ...feed.growth,
    onGrown: async () => {
      throw new Error("marker write failed");
    },
  };
  let open!: () => void;
  const gate = new Promise<void>((r) => {
    open = r;
  });
  await expect(
    withPoolGrant(
      pool,
      { lane: "background", priority: "normal", max: 2, growth: failing },
      async (g) => {
        const runs = [1, 2].map(() => g.run(() => gate));
        await settle();
        open();
        await Promise.all(runs);
      },
    ),
  ).rejects.toThrow(/marker write failed/);
});

// A rigid share's floor reaches the pool, so a heavy holder whose peak cannot
// shrink is never handed a short share; an elastic one passes none.
test("withPoolGrant forwards a rigid share's min to the pool, and none for an elastic one", async () => {
  const pool = fakePool(5);
  await withPoolGrant(
    pool,
    { lane: "background", priority: "normal", max: 5, min: 5 },
    async (g) => expect(g.units).toBe(5),
  );
  await withPoolGrant(
    pool,
    { lane: "background", priority: "normal", max: 5 },
    async () => {},
  );
  expect(pool.calls.mins).toEqual([5, undefined]);
});

// The holder runs its granted body out of darwinbg in BOTH lanes, and goes back
// to its own tier afterwards — on success and on a throw. Only a self read is
// trustworthy (spawn-priority), which is exactly what this is. On a host with no
// darwinbg tier the read is `unsupported` throughout.
for (const lane of ["background", "interactive"] as const) {
  test(`withPoolGrant lifts a ${lane} holder for fn, then restores its tier`, async () => {
    const before = readDarwinBackground().kind;
    const inside = await withPoolGrant(
      fakePool(1),
      { lane, priority: "normal", max: 1 },
      async () => readDarwinBackground().kind,
    );
    expect(inside).toBe(
      before === "unsupported" ? "unsupported" : "foreground",
    );
    expect(readDarwinBackground().kind).toBe(before);

    await withPoolGrant(
      fakePool(1),
      { lane, priority: "normal", max: 1 },
      async () => {
        throw new Error("boom");
      },
    ).catch((err: unknown) => {
      if (!(err instanceof Error && err.message === "boom")) throw err;
    });
    expect(readDarwinBackground().kind).toBe(before);
  });
}

test("withPoolGrant releases the share when fn throws", async () => {
  const pool = fakePool(1);
  const err = await withPoolGrant(
    pool,
    { lane: "background", priority: "normal", max: 1 },
    async () => {
      throw new Error("boom");
    },
  ).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toBe("boom");
  expect(pool.calls.released).toBe(1);
});

test("inheritedGrant reads the HOST_GRANT key and bounds grant.run to units", async () => {
  await withEnv({ HOST_GRANT: "3", LANE: "interactive" }, async () => {
    const g = inheritedGrant();
    expect(g).toBeDefined();
    expect(g!.units).toBe(3);
    // The lane is a field, not only an env string: a child reads lane-shaped
    // decisions (its type-check worker's slot and priority) off the grant.
    expect(g!.lane).toBe("interactive");
    // A share of the whole grant hands a child the very values it was built
    // from.
    await g!.run(
      async (share) => {
        expect(share.env()).toEqual(
          envEntries({ HOST_GRANT: "3", LANE: "interactive" }),
        );
      },
      { units: 3 },
    );

    // 9 tasks through a 3-unit grant: concurrency must never exceed 3.
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 9 }, () =>
        g!.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 15));
          active--;
        }),
      ),
    );
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(0);
  });
});

// A grant built from an env count, with the env restored afterwards. Pure
// in-process (no flock), so the weighted-spend cases below cost nothing.
async function withInheritedUnits(
  units: number,
  body: (
    grant: NonNullable<ReturnType<typeof inheritedGrant>>,
  ) => Promise<void>,
): Promise<void> {
  await withEnv({ HOST_GRANT: String(units) }, async () => {
    const grant = inheritedGrant();
    expect(grant).toBeDefined();
    await body(grant!);
  });
}

test("a 1-unit grant runs a 2-unit request rather than waiting forever", async () => {
  await withInheritedUnits(1, async (grant) => {
    // The grant IS the ceiling: the spend clamps to the units held, so a heavy
    // child on a reduced grant just runs at weight 1. Without the clamp this
    // would queue for capacity that can never appear, and the test would hang.
    expect(await grant.run(async () => "ran", { units: 2 })).toBe("ran");
    // And the grant is intact afterwards — the clamped spend was released.
    expect(await grant.run(async () => "again")).toBe("again");
  });
});

test("a 3-unit grant bounds concurrency by WEIGHT, not by call count", async () => {
  await withInheritedUnits(3, async (grant) => {
    let heavyActive = 0;
    let heavyPeak = 0;
    let units = 0;
    let unitPeak = 0;

    const heavy = () =>
      grant.run(
        async () => {
          heavyActive++;
          units += 2;
          heavyPeak = Math.max(heavyPeak, heavyActive);
          unitPeak = Math.max(unitPeak, units);
          await new Promise((r) => setTimeout(r, 15));
          units -= 2;
          heavyActive--;
        },
        { units: 2 },
      );
    const light = () =>
      grant.run(async () => {
        units++;
        unitPeak = Math.max(unitPeak, units);
        await new Promise((r) => setTimeout(r, 15));
        units--;
      });

    await Promise.all([heavy(), heavy(), light(), light(), heavy()]);

    // Two 2-unit children cannot fit in 3 units, so they serialize...
    expect(heavyPeak).toBe(1);
    // ...and no instant ever exceeded the grant's units.
    expect(unitPeak).toBeLessThanOrEqual(3);
    expect(unitPeak).toBeGreaterThan(0);
  });
});

test("grant.run rejects a nonsense unit count", async () => {
  await withInheritedUnits(2, async (grant) => {
    for (const bad of [0, -1, 1.5]) {
      expect(() => grant.run(async () => {}, { units: bad })).toThrow(
        /positive integer/,
      );
    }
  });
});

test("inheritedGrant defaults the lane to background when the LANE key is unset", async () => {
  await withEnv({ HOST_GRANT: "2", LANE: undefined }, () => {
    const g = inheritedGrant();
    expect(g?.lane).toBe("background");
    return g!.run(
      async (share) => {
        expect(share.env()).toEqual(
          envEntries({ HOST_GRANT: "2", LANE: "background" }),
        );
      },
      { units: 2 },
    );
  });
});

// The 2026-11-18 OOM: a build handed its check child the whole grant and spent
// the same unit on its web pipeline meanwhile. A share's units are the parent's
// no longer until the child is done.
test("a share handed to a child is not spent by the holder meanwhile", async () => {
  await withInheritedUnits(1, async (grant) => {
    const order: string[] = [];
    let releaseChild!: () => void;
    const childDone = new Promise<void>((r) => (releaseChild = r));
    let childStarted!: () => void;
    const started = new Promise<void>((r) => (childStarted = r));
    const child = grant.run(async (share) => {
      expect(share.units).toBe(1);
      order.push("child:start");
      childStarted();
      await childDone;
      order.push("child:end");
    });
    const own = grant.run(async () => {
      order.push("own");
    });
    await started;
    // Several macrotask turns: the holder's own run still waits for the unit
    // the child holds.
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(["child:start"]);
    releaseChild();
    await Promise.all([child, own]);
    expect(order).toEqual(["child:start", "child:end", "own"]);
  });
});

test("inheritedGrant returns undefined for absent or invalid HOST_GRANT", async () => {
  await withEnv({ HOST_GRANT: undefined }, () => {
    expect(inheritedGrant()).toBeUndefined();
  });
  for (const bad of ["0", "-1", "abc", "", "1.5", " "]) {
    await withEnv({ HOST_GRANT: bad }, () => {
      expect(inheritedGrant()).toBeUndefined();
    });
  }
});

test("withPoolGrant hands its capacity feed to the acquire", async () => {
  const pool = fakePool(1);
  const opts = { lane: "background", priority: "normal", max: 9 } as const;
  const feed = {
    read: () => Promise.resolve(2),
    follow: () =>
      Promise.resolve({ capacity: 2, stop: () => Promise.resolve() }),
  };
  await withPoolGrant(pool, { ...opts, capacity: feed }, async () => {});
  await withPoolGrant(pool, opts, async () => {});
  expect(pool.calls.capacities).toEqual([feed, undefined]);
});
