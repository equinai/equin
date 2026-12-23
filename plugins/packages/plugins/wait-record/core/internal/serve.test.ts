import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import {
  envEntries,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import type { ChildCount } from "./protocol";
import { serveChildReports, type ChildReports } from "./serve";

// Real child processes over the real socket: what must hold is that a child
// reports with nothing to pass, and is neither slowed, kept alive nor failed by
// an operation that is gone.

const MODULE = join(import.meta.dir, "../index.ts");

interface Heard {
  words: string;
  atMs: number;
  /** `undefined` while open; `null` when the child went without ending it. */
  ended?: number | null;
}

let served: ChildReports | undefined;
let counts: (ChildCount | null)[] = [];
afterEach(() => served?.close());

function serve(): Heard[] {
  const heard: Heard[] = [];
  counts = [];
  const hear = (words: string, atMs: number) => {
    const entry: Heard = { words, atMs };
    heard.push(entry);
    return (durationMs?: number) => {
      entry.ended = durationMs ?? null;
    };
  };
  served = serveChildReports({
    onWait: hear,
    onStep: (name, atMs) => hear(`step ${name}`, atMs),
    onCount: (count) => counts.push(count),
  });
  return heard;
}

function child(body: string, env?: Record<string, string>) {
  return run(
    `const wait = askWait({ kind: "lock", name: "install" });
     wait.blocked();
     ${body}`,
    env,
  );
}

function run(
  body: string,
  env = envEntries({ OP_WAITS: readEnv("OP_WAITS") }),
) {
  return Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { askWait, parentOp } = await import(${JSON.stringify(MODULE)});
       const pause = (ms) => new Promise((r) => setTimeout(r, ms));
       ${body}`,
    ],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } },
  );
}

async function until(ok: () => boolean): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!ok()) {
    if (performance.now() > deadline) throw new Error("not within 5 s");
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("what a child reports of its own work", () => {
  test("a step once it is slow, a count at once, and the count goes with it", async () => {
    const heard = serve();
    const proc = run(`
      const op = parentOp();
      op.count({ done: 1, total: 3 });
      const steps = op.slowSteps(300);
      const quick = steps("check/quick"), slow = steps("check/slow");
      quick.begin(); slow.begin();
      await pause(50); quick.end();
      await pause(600); slow.end(); slow.end();
      op.count({ done: 3, total: 3 });
      await pause(200); process.exit(0);`);
    await until(() => heard.length === 1);
    expect(heard[0]?.words).toBe("step check/slow");
    expect(counts).toEqual([{ done: 1, total: 3 }]);
    expect(await proc.exited).toBe(0);
    await until(() => counts.length === 3);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.ended).toBeGreaterThanOrEqual(550);
    expect(counts.slice(1)).toEqual([{ done: 3, total: 3 }, null]);
  }, 15_000);

  test("a child killed mid-step ends the step and drops its count", async () => {
    const heard = serve();
    const proc = run(`
      const op = parentOp();
      op.count({ done: 1, total: 3 });
      op.slowSteps(100)("check/slow").begin();
      await pause(60000);`);
    await until(() => heard.length === 1);
    proc.kill("SIGKILL");
    await until(() => counts.length === 2);
    expect(heard[0]?.ended).toBeNull();
    expect(counts[1]).toBeNull();
  }, 15_000);

  test("a child that counted earlier leaves a later one's count alone", async () => {
    serve();
    const path = readEnv("OP_WAITS")!;
    const first = connect(path);
    first.write('{"e":"count","done":1,"total":9}\n');
    await until(() => counts.length === 1);
    const second = connect(path);
    second.write('{"e":"count","done":2,"total":5}\n');
    await until(() => counts.length === 2);
    first.destroy();
    await new Promise((r) => setTimeout(r, 100));
    expect(counts).toHaveLength(2);
    second.destroy();
    await until(() => counts.length === 3);
    expect(counts[2]).toBeNull();
  });

  test("no operation, or one already gone, costs the child nothing", async () => {
    const work = `
      const op = parentOp();
      op?.count({ done: 1, total: 3 });
      const step = op?.slowSteps(50)("check/slow");
      step?.begin(); await pause(200); step?.end();
      op?.count({ done: 2, total: 3 });`;
    serve();
    const gone = envEntries({ OP_WAITS: readEnv("OP_WAITS") });
    served?.close();
    for (const env of [gone, {}]) {
      const proc = run(work, env);
      expect(await proc.exited).toBe(0);
      expect(await new Response(proc.stderr).text()).toBe("");
    }
  }, 15_000);
});

describe("serveChildReports", () => {
  test("a child's wait is heard while it lasts, and its end just before it exits", async () => {
    const heard = serve();
    const proc = child(
      `await pause(1400); wait.end("acquired"); process.exit(0);`,
    );
    await until(() => heard.length === 1);
    expect(heard[0]?.words).toBe("install lock");
    expect(heard[0]?.ended).toBeUndefined();
    expect(await proc.exited).toBe(0);
    await until(() => heard[0]?.ended !== undefined);
    expect(heard[0]?.ended).toBeGreaterThanOrEqual(1_300);
  }, 15_000);

  test("a child killed mid-wait ends it", async () => {
    const heard = serve();
    const proc = child(`await pause(60000);`);
    await until(() => heard.length === 1);
    proc.kill("SIGKILL");
    await until(() => heard[0]?.ended !== undefined);
    expect(heard[0]?.ended).toBeNull();
  }, 15_000);

  test("an operation gone first costs the child nothing", async () => {
    serve();
    const env = envEntries({ OP_WAITS: readEnv("OP_WAITS") });
    served?.close();
    const proc = child(`await pause(1200); wait.end("acquired");`, env);
    expect(await proc.exited).toBe(0);
    expect(await new Response(proc.stderr).text()).toBe("");
  }, 15_000);

  test("an open connection does not keep the child alive", async () => {
    const heard = serve();
    // Its wait never ends, and nothing else holds it up past 1.2 s.
    const proc = child(`await pause(1200);`);
    expect(await proc.exited).toBe(0);
    expect(heard).toHaveLength(1);
  }, 15_000);

  test("lines that are no report are skipped, split ones joined", async () => {
    const heard = serve();
    const socket = connect(readEnv("OP_WAITS")!);
    socket.write('{"e":"count","done":"1","total":2}\n{"e":"step","id":3}\n');
    socket.write('nonsense\n{"e":"start"}\n{"e":"new","id":1}\nnull\n');
    socket.write('{"e":"end","id":9,"durationMs":5}\n{"e":"start","id":1,"wo');
    await new Promise((r) => setTimeout(r, 50));
    socket.write('rds":"x lock","atMs":5,"later":true}\n');
    await until(() => heard.length === 1);
    expect(heard[0]).toEqual({ words: "x lock", atMs: 5 });
    socket.destroy();
    await until(() => heard[0]?.ended === null);
  });

  test("closing removes the socket and the env entry", () => {
    serve();
    const path = readEnv("OP_WAITS")!;
    expect(existsSync(path)).toBe(true);
    served?.close();
    expect(existsSync(path)).toBe(false);
    expect(readEnv("OP_WAITS")).toBeUndefined();
  });
});
