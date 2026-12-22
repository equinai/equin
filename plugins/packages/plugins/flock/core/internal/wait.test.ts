import { afterEach, describe, expect, test } from "bun:test";
import { closeSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UNRECORDED } from "@plugins/packages/plugins/wait-record/core";
import { collectWaits } from "@plugins/packages/plugins/wait-record/core/testing";
import { flockTry } from "./flock";
import { FlockWaitExitedError, waitForFlock, type HeldFlock } from "./wait";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const within = <T>(p: Promise<T>, ms: number): Promise<T | "timeout"> =>
  Promise.race([
    p,
    new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms)),
  ]);

describe("waitForFlock (real flocks)", () => {
  // macOS wakes ONE blocked flock waiter per release and parks the others
  // behind it, so shared waiters used to be granted one at a time — each only
  // when the one before it released. On 2026-11-18 ten agent builds waiting
  // shared at the build gate ran strictly one after the other on an idle host.
  test("every shared waiter is granted once the exclusive holder releases", async () => {
    dir = mkdtempSync(join(tmpdir(), "flock-wait-"));
    const file = join(dir, "gate.lock");
    const fd = openSync(file, "w");
    expect(flockTry(fd)).toBe(true);

    const waits = [0, 1, 2].map(() => waitForFlock(file, { shared: true }));
    // Let all three block in the kernel behind the exclusive holder.
    await new Promise((r) => setTimeout(r, 1500));
    closeSync(fd);

    const held: HeldFlock[] = [];
    try {
      const all = await within(
        Promise.all(waits.map((w) => w.then((h) => (held.push(h), h)))),
        5000,
      );
      expect(all).not.toBe("timeout");
      expect(held.length).toBe(3);
    } finally {
      await Promise.all(held.map((h) => h.release()));
      // A waiter never granted releases the moment it is.
      void Promise.all(waits.map((w) => w.then((h) => h.release())));
    }
  }, 20_000);

  // 2026-12-01 (report-1796148793-wvau3r): the gateway stops a backend by
  // SIGTERMing its whole process group, and a hot restart's drain did so while
  // a spawn on the old backend waited on an uncontended lock. The waiter child
  // was in that group, exited on the SIGTERM, and the wait failed. The waiter
  // is the waiting process's alone: a signal to its group must not end it.
  test("a SIGTERM to the waiting process's group does not end its wait", async () => {
    dir = mkdtempSync(join(tmpdir(), "flock-wait-"));
    const file = join(dir, "held.lock");
    const fd = openSync(file, "w");
    expect(flockTry(fd)).toBe(true);

    // A waiting process that leads its own group (as a backend does) and,
    // like a draining backend, keeps going through a SIGTERM.
    const waitModule = fileURLToPath(new URL("./wait.ts", import.meta.url));
    const waiter = Bun.spawn(
      [
        process.execPath,
        "-e",
        `process.on("SIGTERM", () => console.log("sigterm"));
         const { waitForFlock } = await import(${JSON.stringify(waitModule)});
         console.log("waiting");
         const held = await waitForFlock(${JSON.stringify(file)});
         console.log("granted");
         await held.release();
         process.exit(0);`,
      ],
      { detached: true, stdout: "pipe", stderr: "inherit" },
    );
    try {
      const reader = waiter.stdout.getReader();
      const decoder = new TextDecoder();
      let out = "";
      const readUntil = async (token: string): Promise<void> => {
        while (!out.includes(token)) {
          const { done, value } = await reader.read();
          if (value) out += decoder.decode(value, { stream: true });
          if (done) throw new Error(`waiter ended before "${token}": ${out}`);
        }
      };
      await readUntil("waiting");
      // Let the waiter's child spawn and park on the held lock.
      await new Promise((r) => setTimeout(r, 1000));
      process.kill(-waiter.pid, "SIGTERM");
      await readUntil("sigterm");
      await new Promise((r) => setTimeout(r, 500));
      closeSync(fd);
      expect(
        await within(
          readUntil("granted").then(() => "ok"),
          5000,
        ),
      ).toBe("ok");
      expect(await waiter.exited).toBe(0);
    } finally {
      waiter.kill(9);
      await waiter.exited;
    }
  }, 20_000);

  test("a child that ends without granting fails with its exit status and reason", async () => {
    // A lock under a regular file: the child cannot create its directory.
    dir = mkdtempSync(join(tmpdir(), "flock-wait-"));
    const notADir = join(dir, "file");
    closeSync(openSync(notADir, "w"));
    let caught: unknown;
    try {
      await waitForFlock(join(notADir, "x.lock"));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(FlockWaitExitedError);
    const err = caught as FlockWaitExitedError;
    expect(err.exitCode).toBe(1);
    expect(err.said).toStartWith("failed: ");
    expect(err.said).toMatch(/EEXIST|ENOTDIR/);
    expect(err.message).toContain(err.said);
  }, 20_000);
});

test("a wait is recorded once under the lock's name, and not when it is part of another", async () => {
  dir = mkdtempSync(join(tmpdir(), "flock-wait-"));
  const file = join(dir, "size.lock");
  const name = `${dir.split("/").at(-1)}/size`;
  const asks = await collectWaits(async (soFar) => {
    const fd = openSync(file, "w");
    flockTry(fd);
    const waiting = waitForFlock(file);
    expect(soFar).toMatchObject([{ blocked: [null], end: null }]);
    closeSync(fd);
    await (await waiting).release();
    const cancel = new AbortController();
    cancel.abort(new Error("stop"));
    await expect(waitForFlock(file, { signal: cancel.signal })).rejects.toThrow(
      "stop",
    );
    await (await waitForFlock(file, { within: UNRECORDED })).release();
  });
  expect(asks.map((a) => [a.on, a.end])).toEqual([
    [{ kind: "lock", name }, "acquired"],
    [{ kind: "lock", name }, "aborted"],
  ]);
}, 20_000);
