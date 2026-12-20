/**
 * `notifyEverySubscribed()` — an external resource's change that names no
 * tuple recomputes every tuple subscribed now. A param'd resource's
 * `notify()` with no params reaches only `{}`, which none of its readers
 * holds (task-1797766094-afcd23: the Slides pane never left "Checking
 * LibreOffice…"), so the "every tuple" change has its own spelling.
 */

import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { createHarness, tick } from "./test-support";

describe("notifyEverySubscribed", () => {
  test("recomputes every subscribed tuple; notify() with no params reaches none of them", async () => {
    const h = createHarness();
    const loads: string[] = [];
    let n = 0;
    const r = h.runtime.defineExternalResource<number, { id: string }>({
      key: "every",
      mode: "push",
      schema: z.number(),
      loader: async ({ id }) => {
        loads.push(id);
        return ++n;
      },
    });
    await h.subscribe("every", { id: "a" });
    await h.subscribe("every", { id: "b" });
    const updates = () =>
      h.frames
        .filter((f) => f.key === "every" && f.kind === "update")
        .map((f) => (f.params as { id: string }).id)
        .sort();
    expect(updates()).toEqual([]);

    // The `{}` tuple nobody holds: no reader is pushed anything.
    r.notify();
    await tick();
    expect(updates()).toEqual([]);

    loads.length = 0;
    r.notifyEverySubscribed();
    await tick();
    expect(loads.sort()).toEqual(["a", "b"]);
    expect(updates()).toEqual(["a", "b"]);
  });

  test("a tuple released before the call is not recomputed", async () => {
    const h = createHarness();
    const loads: string[] = [];
    const r = h.runtime.defineExternalResource<number, { id: string }>({
      key: "every-released",
      mode: "push",
      schema: z.number(),
      loader: async ({ id }) => {
        loads.push(id);
        return loads.length;
      },
    });
    await h.subscribe("every-released", { id: "a" });
    await h.subscribe("every-released", { id: "b" });
    await h.unsub("every-released", { id: "b" });
    loads.length = 0;
    r.notifyEverySubscribed();
    await tick();
    expect(loads).toEqual(["a"]);
  });
});
