import { describe, expect, test } from "bun:test";
import { EMPTY_PROJECTION } from "../../server/internal/reducer";
import type { AgentRow } from "../../server/internal/rows";
import {
  createAgentRowLeases,
  type AgentRowStore,
  type CursorMove,
} from "./agent-row-lease";

const ROW: AgentRow = {
  ...EMPTY_PROJECTION,
  worktreePath: "/w",
  eventsPosition: null,
};

/** A store over one in-memory table, recording every write's patch. */
function fakeStore(): AgentRowStore & {
  rows: Map<string, AgentRow>;
  writes: Partial<AgentRow>[];
  failNext: boolean;
} {
  const rows = new Map<string, AgentRow>([["a", ROW]]);
  const writes: Partial<AgentRow>[] = [];
  const store = {
    rows,
    writes,
    failNext: false,
    read: async (id: string) => rows.get(id) ?? null,
    readMany: async (ids: readonly string[]) =>
      new Map(
        ids.flatMap((id) => {
          const row = rows.get(id);
          return row ? [[id, row] as const] : [];
        }),
      ),
    update: async (id: string, prev: AgentRow, patch: Partial<AgentRow>) => {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("db down");
      }
      writes.push(patch);
      if (!rows.has(id)) return null;
      const row = { ...prev, ...patch };
      rows.set(id, row);
      return row;
    },
    reset: async (id: string, worktreePath: string) => {
      const row = { ...ROW, worktreePath };
      writes.push({ cursorSeq: 0 });
      rows.set(id, row);
      return row;
    },
    advance: async (id: string, move: CursorMove) => {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("db down");
      }
      writes.push({ ...move });
      const row = rows.get(id);
      // Forward only, as the DB's conditional UPDATE.
      if (row && row.cursorSeq <= move.cursorSeq)
        rows.set(id, { ...row, ...move });
    },
  };
  return store;
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("createAgentRowLeases", () => {
  test("a cursor move is held, read back at once, and written once within the flush delay", async () => {
    const store = fakeStore();
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 20,
      onFlushFailure: async (_id, err) => {
        throw err;
      },
    });
    for (const seq of [1, 2, 3]) {
      await leases.lease("a", async (l) => {
        l.advance({ cursorSeq: seq, eventsPosition: { ino: 1, offset: seq } });
      });
    }
    expect(store.writes).toEqual([]);
    expect((await leases.current("a"))?.cursorSeq).toBe(3);
    expect(store.rows.get("a")?.cursorSeq).toBe(0);
    await tick(40);
    expect(store.writes).toEqual([
      { cursorSeq: 3, eventsPosition: { ino: 1, offset: 3 } },
    ]);
    expect(store.rows.get("a")?.cursorSeq).toBe(3);
  });

  test("the next write carries a held move, and no flush follows it", async () => {
    const store = fakeStore();
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 20,
      onFlushFailure: async (_id, err) => {
        throw err;
      },
    });
    await leases.lease("a", async (l) => {
      l.advance({ cursorSeq: 4, eventsPosition: { ino: 1, offset: 40 } });
      await l.update({ cursorSeq: 5, working: true });
    });
    await tick(40);
    expect(store.writes).toEqual([
      { cursorSeq: 5, eventsPosition: { ino: 1, offset: 40 }, working: true },
    ]);
  });

  test("release writes a held move before the row stops being held", async () => {
    const store = fakeStore();
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 60_000,
      onFlushFailure: async (_id, err) => {
        throw err;
      },
    });
    await leases.lease("a", async (l) => {
      l.advance({ cursorSeq: 7, eventsPosition: null });
      await l.release();
    });
    expect(store.writes).toEqual([{ cursorSeq: 7, eventsPosition: null }]);
    // Not held any more: the next read is the store's, now current.
    store.rows.set("a", { ...store.rows.get("a")!, cursorSeq: 8 });
    expect((await leases.current("a"))?.cursorSeq).toBe(8);
  });

  test("a held move never sets the stored cursor behind a newer write (two backends at a switch)", async () => {
    const store = fakeStore();
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 60_000,
      onFlushFailure: async (_id, err) => {
        throw err;
      },
    });
    await leases.lease("a", async (l) => {
      l.advance({ cursorSeq: 100, eventsPosition: { ino: 1, offset: 100 } });
      // Meanwhile the successor wrote the projection at 105.
      store.rows.set("a", {
        ...store.rows.get("a")!,
        cursorSeq: 105,
        eventsPosition: { ino: 1, offset: 105 },
        working: true,
      });
      await l.release();
    });
    expect(store.rows.get("a")?.cursorSeq).toBe(105);
    expect(store.rows.get("a")?.eventsPosition).toEqual({
      ino: 1,
      offset: 105,
    });
  });

  test("a reset voids a move held on the old row", async () => {
    const store = fakeStore();
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 20,
      onFlushFailure: async (_id, err) => {
        throw err;
      },
    });
    await leases.lease("a", async (l) => {
      l.advance({ cursorSeq: 9, eventsPosition: null });
      await l.reset("/w2", "s");
    });
    await tick(40);
    expect(store.writes).toEqual([{ cursorSeq: 0 }]);
    expect(store.rows.get("a")?.cursorSeq).toBe(0);
  });

  test("a failed flush is reported and the move stays held for the next write", async () => {
    const store = fakeStore();
    const failures: string[] = [];
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 10,
      onFlushFailure: async (id) => {
        failures.push(id);
      },
    });
    store.failNext = true;
    await leases.lease("a", async (l) => {
      l.advance({ cursorSeq: 2, eventsPosition: null });
    });
    await tick(30);
    expect(failures).toEqual(["a"]);
    await leases.lease("a", async (l) => {
      await l.update({ working: true });
    });
    expect(store.writes).toEqual([
      { cursorSeq: 2, eventsPosition: null, working: true },
    ]);
  });

  test("advancing a row that is not there throws", async () => {
    const store = fakeStore();
    const leases = createAgentRowLeases({
      store,
      flushAfterMs: 10,
      onFlushFailure: async () => undefined,
    });
    await expect(
      leases.lease("missing", async (l) => {
        l.advance({ cursorSeq: 1, eventsPosition: null });
      }),
    ).rejects.toThrow("no row held");
  });
});
