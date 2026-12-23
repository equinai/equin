import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sweepEndedLeases } from "./sweep";

const HOUR = 60 * 60_000;
const NOW = Date.now();
/** Above any pid macOS or Linux hands out by default. */
const DEAD_PID = 2 ** 30;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ob-sweep-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function put(name: string, ageHours: number, text = ""): Promise<void> {
  const path = join(dir, name);
  await writeFile(path, text);
  const at = new Date(NOW - ageHours * HOUR);
  await utimes(path, at, at);
}

test("a day-old lease whose process is gone loses its pid file and log", async () => {
  await put("ob-a-0001.pid", 25, `${DEAD_PID}\n`);
  await put("ob-a-0001.log", 25);
  await put("ob-b-0002.log", 25, "launch failed");
  await sweepEndedLeases(dir, NOW);
  expect(await readdir(dir)).toEqual([]);
});

test("a live lease, a recent one and a file that is no lease's stay", async () => {
  await put("ob-a-0001.pid", 25, `${process.pid}\n`);
  await put("ob-a-0001.log", 25);
  await put("ob-b-0002.log", 1, "launch failed");
  await put("other.txt", 25);
  await sweepEndedLeases(dir, NOW);
  expect((await readdir(dir)).sort()).toEqual([
    "ob-a-0001.log",
    "ob-a-0001.pid",
    "ob-b-0002.log",
    "other.txt",
  ]);
});
