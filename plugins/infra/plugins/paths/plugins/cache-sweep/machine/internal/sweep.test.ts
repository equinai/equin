import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CacheSweep } from "@plugins/infra/plugins/paths/core";
import { selectEvictions, sweepCacheDir } from "./sweep";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = 100 * DAY;

const file = (name: string, bytes: number, lastUsedMs: number) => ({
  name,
  bytes,
  lastUsedMs,
  folder: false,
});

const reasons = (out: { name: string; reason: string }[]) =>
  out.map((e) => [e.name, e.reason]);

test("age pass: a file unused past the age goes, one at the age stays", () => {
  const out = selectEvictions(
    [file("old", 1, now - 30 * DAY - 1), file("edge", 1, now - 30 * DAY)],
    { unusedForDays: 30 },
    now,
  );
  expect(reasons(out)).toEqual([["old", "unused"]]);
});

test("no maxBytes: no size pass", () => {
  const out = selectEvictions(
    [file("a", 1e12, now), file("b", 1e12, now - DAY)],
    { unusedForDays: 30 },
    now,
  );
  expect(out).toEqual([]);
});

test("size pass: least recently used go until the rest fit; live in-progress entries count but are never chosen", () => {
  const sweep: CacheSweep = {
    unusedForDays: 30,
    maxBytes: 24,
    inProgress: [
      { match: /^\.tmp-/, abandonedAfterMs: HOUR, label: "stale-tmp" },
    ],
  };
  const out = selectEvictions(
    [
      file(".tmp-dead", 5, now - HOUR - 1),
      file(".tmp-old", 5, now - 2 * DAY),
      file(".tmp-fresh", 5, now),
      file("old.jpg", 10, now - 31 * DAY),
      file("a.jpg", 10, now - 3 * DAY),
      file("b.jpg", 10, now - 2 * DAY),
      file("c.jpg", 10, now - 1 * DAY),
    ],
    sweep,
    now,
  );
  expect(reasons(out)).toEqual([
    [".tmp-dead", "stale-tmp"],
    [".tmp-old", "stale-tmp"],
    ["old.jpg", "unused"],
    ["a.jpg", "over-cap"],
    ["b.jpg", "over-cap"],
  ]);
});

test("in-progress rules: first match wins, each with its own age, never aged out as unused", () => {
  const sweep: CacheSweep = {
    unusedForDays: 30,
    inProgress: [
      { match: /^\.tmp-/, abandonedAfterMs: 2 * HOUR, label: "stale-tmp" },
      {
        match: /\.src\.[a-z]+$/,
        abandonedAfterMs: 2 * HOUR,
        label: "orphan-source",
      },
    ],
  };
  const out = selectEvictions(
    [
      file(".tmp-x.src.pptx", 1, now - 3 * HOUR),
      file("k.src.pptx", 1, now - 3 * HOUR),
      file("j.src.odp", 1, now - HOUR),
    ],
    sweep,
    now,
  );
  expect(reasons(out)).toEqual([
    [".tmp-x.src.pptx", "stale-tmp"],
    ["k.src.pptx", "orphan-source"],
  ]);
});

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function put(path: string, bytes: number, ageMs: number, nowMs: number): void {
  writeFileSync(path, "x".repeat(bytes));
  const t = (nowMs - ageMs) / 1000;
  utimesSync(path, t, t);
}

test("on disk: removes dead temp files and folders, unused files, the oldest past the cap; leaves other folders", async () => {
  dir = mkdtempSync(join(tmpdir(), "cache-sweep-"));
  const nowMs = Date.now();
  put(join(dir, "old.bin"), 10, 31 * DAY, nowMs);
  put(join(dir, "a.bin"), 10, 2 * DAY, nowMs);
  put(join(dir, "b.bin"), 10, 1 * DAY, nowMs);
  put(join(dir, ".tmp-dead"), 3, 3 * HOUR, nowMs);
  put(join(dir, ".tmp-live"), 3, 0, nowMs);
  // A dead work folder (folders: true) and a folder no rule takes.
  mkdirSync(join(dir, ".tmp-work-1"));
  put(join(dir, ".tmp-work-1", "inner"), 100, 0, nowMs);
  const t = (nowMs - 3 * HOUR) / 1000;
  utimesSync(join(dir, ".tmp-work-1"), t, t);
  mkdirSync(join(dir, "memo"));
  utimesSync(join(dir, "memo"), 0, 0);

  const r = await sweepCacheDir(
    dir,
    {
      unusedForDays: 30,
      maxBytes: 15,
      inProgress: [
        {
          match: /^\.tmp-/,
          abandonedAfterMs: 2 * HOUR,
          folders: true,
          label: "stale-tmp",
        },
      ],
    },
    nowMs,
  );

  expect(existsSync(join(dir, "old.bin"))).toBe(false);
  expect(existsSync(join(dir, "a.bin"))).toBe(false);
  expect(existsSync(join(dir, "b.bin"))).toBe(true);
  expect(existsSync(join(dir, ".tmp-dead"))).toBe(false);
  expect(existsSync(join(dir, ".tmp-live"))).toBe(true);
  expect(existsSync(join(dir, ".tmp-work-1"))).toBe(false);
  expect(existsSync(join(dir, "memo"))).toBe(true);
  expect(r).toEqual({ removed: 4, removedBytes: 23, keptBytes: 13 });
});

test("on disk: a missing dir is an empty one", async () => {
  expect(
    await sweepCacheDir(
      join(tmpdir(), "cache-sweep-missing-nonexistent"),
      { unusedForDays: 30 },
      Date.now(),
    ),
  ).toEqual({ removed: 0, removedBytes: 0, keptBytes: 0 });
});
