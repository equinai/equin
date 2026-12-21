import {
  asAppPath,
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listChannelsInDir, readTail } from "./persist";

// Hermetic: everything runs in an isolated temp dir. We never touch the real
// ~/.equin logs. The WRITE/rotation path moved to file-sink (its own tests
// cover rotation/keep/dup-id), so here we only exercise the READ path — seeding
// fixture files directly on disk with the `{t,stream,line}` JSONL envelope.

let dir: AppPath;

beforeEach(() => {
  dir = asAppPath(mkdtempSync(join(tmpdir(), "log-read-")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function envelope(n: number): string {
  return JSON.stringify({ t: n, stream: "stdout", line: `line-${n}` });
}

function seed(channel: string, lines: string[]): void {
  writeFileSync(join(dir, channel), lines.join("\n") + "\n");
}

describe("listChannelsInDir", () => {
  test("excludes rotated files (`channel.jsonl.N`)", async () => {
    // A live file plus two rotations on disk — only the live channel is listed.
    seed("channel.jsonl", [envelope(1)]);
    seed("channel.jsonl.1", [envelope(0)]);
    seed("channel.jsonl.2", [envelope(-1)]);
    expect(await listChannelsInDir(dir)).toEqual(["channel"]);
  });

  test("returns [] for a missing dir (ENOENT), not an error", async () => {
    expect(await listChannelsInDir(joinAppPath(dir, "does-not-exist"))).toEqual(
      [],
    );
  });
});

describe("readTail", () => {
  test("returns the last N entries of the live file", async () => {
    seed(
      "channel.jsonl",
      Array.from({ length: 10 }, (_, i) => envelope(i)),
    );
    const entries = await readTail(joinAppPath(dir, "channel.jsonl"), {
      last: 3,
    });
    expect(entries?.map((e) => e.line)).toEqual(["line-7", "line-8", "line-9"]);
  });

  test("tolerates a corrupt/partial trailing line", async () => {
    writeFileSync(
      join(dir, "channel.jsonl"),
      envelope(1) + "\n" + envelope(2) + "\n" + "{not-json" + "\n",
    );
    const entries = await readTail(joinAppPath(dir, "channel.jsonl"), {
      last: 10,
    });
    expect(entries?.map((e) => e.line)).toEqual(["line-1", "line-2"]);
  });

  test("missing file returns null (ENOENT), not an empty success", async () => {
    expect(
      await readTail(joinAppPath(dir, "does-not-exist.jsonl"), { last: 5 }),
    ).toBeNull();
  });

  test("walks back across chunk boundaries and returns whole lines in order", async () => {
    // ~2.5 MB: many doubling chunks, lines of varying length (some multi-byte)
    // straddling every chunk edge.
    const lines = Array.from({ length: 20_000 }, (_, i) =>
      JSON.stringify({
        t: i,
        stream: "stdout",
        line: `é-${i}-${"x".repeat(i % 211)}`,
      }),
    );
    seed("channel.jsonl", lines);
    const file = joinAppPath(dir, "channel.jsonl");
    for (const last of [1, 7, 500, 19_999, 20_000, 50_000]) {
      const entries = await readTail(file, { last });
      const want = Math.min(last, 20_000);
      expect(entries?.length).toBe(want);
      expect(entries?.map((e) => e.t)).toEqual(
        Array.from({ length: want }, (_, i) => 20_000 - want + i),
      );
      expect(entries?.at(-1)?.line).toBe(`é-19999-${"x".repeat(19_999 % 211)}`);
    }
  });

  test("stops at the first entry older than `since`", async () => {
    seed(
      "channel.jsonl",
      Array.from({ length: 100 }, (_, i) => envelope(i)),
    );
    const entries = await readTail(joinAppPath(dir, "channel.jsonl"), {
      last: 1000,
      since: 90,
    });
    expect(entries?.map((e) => e.t)).toEqual([
      90, 91, 92, 93, 94, 95, 96, 97, 98, 99,
    ]);
  });

  test("reads the file's first line when it has no newline before it", async () => {
    writeFileSync(join(dir, "channel.jsonl"), envelope(1) + "\n" + envelope(2));
    const entries = await readTail(joinAppPath(dir, "channel.jsonl"), {
      last: 10,
    });
    expect(entries?.map((e) => e.line)).toEqual(["line-1", "line-2"]);
  });

  test("never reads past the byte ceiling, dropping the line it cuts", async () => {
    // ~9 MB of 1 KB lines: past the 8 MB ceiling, so the oldest are not read.
    const pad = "y".repeat(1000);
    const lines = Array.from({ length: 9000 }, (_, i) =>
      JSON.stringify({ t: i, stream: "stdout", line: pad }),
    );
    seed("channel.jsonl", lines);
    const entries = await readTail(joinAppPath(dir, "channel.jsonl"), {
      last: 9000,
    });
    expect(entries!.length).toBeLessThan(9000);
    expect(entries!.length).toBeGreaterThan(8000);
    expect(entries!.at(-1)?.t).toBe(8999);
    // Contiguous: nothing skipped inside the window.
    const ts = entries!.map((e) => e.t);
    expect(ts).toEqual(Array.from({ length: ts.length }, (_, i) => ts[0]! + i));
  });

  test("refuses a bound that is not a positive integer", async () => {
    seed("channel.jsonl", [envelope(1)]);
    await expect(
      readTail(joinAppPath(dir, "channel.jsonl"), { last: 0 }),
    ).rejects.toThrow(RangeError);
  });
});
