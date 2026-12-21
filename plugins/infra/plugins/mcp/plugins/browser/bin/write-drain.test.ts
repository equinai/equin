import { describe, expect, test } from "bun:test";
import { UNREVERTED_WRITE_HEADER } from "@plugins/infra/plugins/request-origin/core";
import {
  createInFlight,
  createLanded,
  isDrainedWrite,
  landedWritesNote,
} from "./write-drain";

describe("isDrainedWrite", () => {
  test("a write is waited for", () => {
    expect(isDrainedWrite("POST", {})).toBe(true);
    expect(isDrainedWrite("DELETE", { "content-type": "a/b" })).toBe(true);
  });

  test("a read never is", () => {
    expect(isDrainedWrite("GET", {})).toBe(false);
    expect(isDrainedWrite("HEAD", {})).toBe(false);
    expect(isDrainedWrite("OPTIONS", {})).toBe(false);
  });

  test("a write stamped as unreverted is not tracked", () => {
    expect(isDrainedWrite("POST", { [UNREVERTED_WRITE_HEADER]: "1" })).toBe(
      false,
    );
  });
});

describe("createInFlight", () => {
  test("nothing outstanding: empty at once", async () => {
    expect(await createInFlight<string>().whenEmpty(10)).toBe(true);
  });

  test("resolves only when the LAST outstanding request is answered", async () => {
    const f = createInFlight<string>();
    f.add("a");
    f.add("b");
    let settled = false;
    const empty = f.whenEmpty(1_000).then((v) => {
      settled = true;
      return v;
    });
    f.remove("a");
    await Promise.resolve();
    expect(settled).toBe(false);
    f.remove("b");
    expect(await empty).toBe(true);
  });

  test("a request still open at the deadline is a timeout, and named", async () => {
    const f = createInFlight<string>();
    f.add("POST /api/config");
    expect(await f.whenEmpty(20)).toBe(false);
    expect(f.pending()).toEqual(["POST /api/config"]);
  });

  test("removing an unknown key wakes nobody", async () => {
    const f = createInFlight<string>();
    f.add("a");
    const empty = f.whenEmpty(30);
    f.remove("x");
    expect(await empty).toBe(false);
  });
});

describe("landed writes", () => {
  const deadline = new Date("2026-12-21T00:22:57.000Z");

  test("nothing landed: no note", () => {
    expect(landedWritesNote(createLanded().take(), deadline)).toBeNull();
  });

  test("a landed write is named once, with when the session closes if left idle", () => {
    const landed = createLanded();
    landed.add("POST http://wt.localhost:8700/api/config-v2/set-field");
    const note = landedWritesNote(landed.take(), deadline);
    expect(note).toContain(
      "a write that closing the session may revert: POST http://wt.localhost:8700/api/config-v2/set-field.",
    );
    expect(note).toContain("2026-12-21T00:22:57.000Z");
    // Taken: the next call says nothing again.
    expect(landedWritesNote(landed.take(), deadline)).toBeNull();
  });

  test("many writes: the first distinct ones are named, the rest counted", () => {
    const landed = createLanded();
    for (let i = 0; i < 7; i++) landed.add(`POST /api/w${i}`);
    landed.add("POST /api/w0");
    const taken = landed.take();
    expect(taken.count).toBe(8);
    expect(taken.named).toHaveLength(5);
    expect(landedWritesNote(taken, deadline)).toContain(
      "8 writes that closing the session may revert: POST /api/w0, POST /api/w1, POST /api/w2, POST /api/w3, POST /api/w4 and 3 more.",
    );
  });
});
