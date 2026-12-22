import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import {
  envEntries,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { serveChildWaits, type ChildWaits } from "./serve";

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

let served: ChildWaits | undefined;
afterEach(() => served?.close());

function serve(): Heard[] {
  const heard: Heard[] = [];
  served = serveChildWaits((words, atMs) => {
    const entry: Heard = { words, atMs };
    heard.push(entry);
    return (durationMs) => (entry.ended = durationMs ?? null);
  });
  return heard;
}

function child(
  body: string,
  env = envEntries({ OP_WAITS: readEnv("OP_WAITS") }),
) {
  return Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { askWait } = await import(${JSON.stringify(MODULE)});
       const pause = (ms) => new Promise((r) => setTimeout(r, ms));
       const wait = askWait({ kind: "lock", name: "install" });
       wait.blocked();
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

describe("serveChildWaits", () => {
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
