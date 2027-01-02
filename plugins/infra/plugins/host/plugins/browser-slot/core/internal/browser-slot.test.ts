import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  envName,
  setEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { createSemaphore } from "@plugins/packages/plugins/semaphore/core";
import { leaseBrowserSlot, shareBrowserSlot } from "./lease";
import {
  serveBrowserSlot,
  type RunSlot,
  type ServedBrowserSlot,
} from "./serve";

// A fake pool in place of the host's: what is asserted is who waits for it, who
// does not, and that every slot comes back.

const served: ServedBrowserSlot[] = [];
afterEach(async () => {
  for (const s of served.splice(0)) await s.close();
  unsetEnv("BROWSER_SLOT");
});

/** A host pool of `size`, and how many runs held it at the busiest moment. */
function fakePool(size: number) {
  const sem = createSemaphore(size);
  const seen = { now: 0, most: 0, taken: 0 };
  const slot: RunSlot = {
    kind: "on-demand",
    hold: (whileHeld, signal) =>
      sem.run(async () => {
        signal.throwIfAborted();
        seen.taken++;
        seen.most = Math.max(seen.most, ++seen.now);
        try {
          await whileHeld();
        } finally {
          seen.now--;
        }
      }),
  };
  return { slot, seen };
}

async function serve(slot: RunSlot): Promise<ServedBrowserSlot> {
  const s = await serveBrowserSlot(slot);
  served.push(s);
  return s;
}

/** Ask as a process the run `s` started. The env is read as the ask is made. */
function inRun<T>(s: ServedBrowserSlot, ask: () => Promise<T>): Promise<T> {
  setEnv("BROWSER_SLOT", s.env[envName("BROWSER_SLOT")]!);
  return ask();
}

const settled = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean): Promise<void> {
  while (!cond()) await settled(5);
}

describe("a run's browser slot", () => {
  test("a script that opens no browser takes none", async () => {
    const pool = fakePool(1);
    const run = await serve(pool.slot);
    await run.close();
    expect(pool.seen.taken).toBe(0);
  });

  test("six scripts started at once drive browsers three at a time", async () => {
    const pool = fakePool(3);
    const runs = await Promise.all(
      Array.from({ length: 6 }, () => serve(pool.slot)),
    );
    await Promise.all(
      runs.map(async (run) => {
        const lease = await inRun(run, leaseBrowserSlot);
        await settled();
        lease.release();
      }),
    );
    expect(pool.seen).toMatchObject({ taken: 6, most: 3 });
  });

  test("a run's second browser shares its slot, given back after the last closes", async () => {
    const pool = fakePool(1);
    const run = await serve(pool.slot);
    const first = await inRun(run, leaseBrowserSlot);
    const second = await inRun(run, leaseBrowserSlot);
    first.release();
    await settled();
    expect(pool.seen.now).toBe(1);
    second.release();
    await until(() => pool.seen.now === 0);
    // And it can be taken again by the same run.
    (await inRun(run, leaseBrowserSlot)).release();
    expect(pool.seen.taken).toBe(2);
  });

  test("a script started by a holder shares its slot instead of waiting for ever; a second beside it is refused", async () => {
    const pool = fakePool(1);
    const run = await serve(pool.slot);
    const own = await inRun(run, leaseBrowserSlot);
    const child = await inRun(run, shareBrowserSlot);
    expect(child).not.toBeNull();
    await expect(inRun(run, shareBrowserSlot)).rejects.toThrow(
      "one after the other",
    );
    // The child outlives its starter's own browser: the slot stays taken.
    own.release();
    await settled();
    expect(pool.seen.now).toBe(1);
    child?.release();
    await until(() => pool.seen.now === 0);
  });

  test("a run that holds no slot, or has ended, has none to share", async () => {
    const pool = fakePool(1);
    const run = await serve(pool.slot);
    expect(await inRun(run, shareBrowserSlot)).toBeNull();
    await run.close();
    expect(await inRun(run, shareBrowserSlot)).toBeNull();
  });

  test("a run admitted before it started answers at once", async () => {
    const run = await serve({ kind: "held" });
    (await inRun(run, leaseBrowserSlot)).release();
    const child = await inRun(run, shareBrowserSlot);
    expect(child).not.toBeNull();
    await expect(inRun(run, shareBrowserSlot)).rejects.toThrow(
      "one after the other",
    );
  });

  test("a slot that cannot be taken refuses the browser with the reason", async () => {
    const run = await serve({
      kind: "on-demand",
      hold: () => Promise.reject(new Error("the pool is broken")),
    });
    await expect(inRun(run, leaseBrowserSlot)).rejects.toThrow(
      "the pool is broken",
    );
  });

  test("outside a run, no browser", async () => {
    unsetEnv("BROWSER_SLOT");
    await expect(leaseBrowserSlot()).rejects.toThrow("./equin run");
    expect(await shareBrowserSlot()).toBeNull();
  });

  test("copies a script starts as plain processes do not share its slot", async () => {
    const run = await serve({ kind: "held" });
    const own = await inRun(run, leaseBrowserSlot);
    const copy = () => {
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          `const { leaseBrowserSlot } = await import(${JSON.stringify(join(import.meta.dir, "../index.ts"))});
           await leaseBrowserSlot().then(() => console.log("held"), (err) => console.log(err.message));`,
        ],
        { env: { ...process.env, ...run.env }, stdout: "pipe" },
      );
      return new Response(child.stdout).text();
    };
    expect(await copy()).toContain("its own `./equin run`");
    own.release();
    await settled();
    expect(await copy()).toContain("held");
  });

  test("a killed script gives its slot back, and one killed while waiting leaves the line", async () => {
    let aborted = false;
    let holds = 0;
    const run = await serve({
      kind: "on-demand",
      hold: async (whileHeld, signal) => {
        if (holds++ === 0) return await whileHeld();
        await new Promise((_, reject) =>
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(signal.reason);
          }),
        );
      },
    });
    const script = () =>
      Bun.spawn(
        [
          process.execPath,
          "-e",
          `const { leaseBrowserSlot } = await import(${JSON.stringify(join(import.meta.dir, "../index.ts"))});
           console.log("asking");
           await leaseBrowserSlot();
           console.log("held");
           setInterval(() => {}, 1000);`,
        ],
        { env: { ...process.env, ...run.env }, stdout: "pipe" },
      );
    const says = async (p: ReturnType<typeof script>, word: string) => {
      let text = "";
      for await (const chunk of p.stdout) {
        text += new TextDecoder().decode(chunk);
        if (text.includes(word)) return;
      }
      throw new Error(`the script ended having said: ${text}`);
    };
    const holder = script();
    await says(holder, "held");
    holder.kill("SIGKILL");
    await holder.exited;
    await settled();
    const waiter = script();
    await says(waiter, "asking");
    await until(() => holds === 2);
    waiter.kill("SIGKILL");
    await until(() => aborted);
  });
});
