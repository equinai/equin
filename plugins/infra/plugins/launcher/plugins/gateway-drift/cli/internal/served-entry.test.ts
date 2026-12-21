import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { runServedEntry } from "./served-entry";

// A stand-in for main's served slot: a directory holding one entry.
const served = mkdtempSync(join(tmpdir(), "served-entry-"));
mkdirSync(join(served, "bin"));
afterAll(() => rmSync(served, { recursive: true, force: true }));

function entry(name: string, body: string): string {
  writeFileSync(join(served, "bin", name), body);
  return `bin/${name}`;
}

const Result = z.object({ argv: z.array(z.string()), cwd: z.string() });

describe("runServedEntry", () => {
  test("runs the entry from the served dir and reads back its result", async () => {
    const lines: string[] = [];
    const run = await runServedEntry({
      served: asAppPath(served),
      entry: entry(
        "ok.ts",
        `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
console.log("out line");
console.error("err line");
writeFileSync(args.at(-1), JSON.stringify({ argv: args.slice(0, -1), cwd: process.cwd() }));`,
      ),
      args: ["adopt", "info", "8700"],
      schema: Result,
      output: (line) => lines.push(line),
    });
    expect(run.exitedOk).toBe(true);
    expect(run.result.argv).toEqual(["adopt", "info", "8700"]);
    // The served tree's code, run there — never the caller's checkout.
    expect(run.result.cwd.endsWith(served.split("/").at(-1)!)).toBe(true);
    expect(lines.sort()).toEqual(["err line", "out line"]);
  });

  test("an entry that exits without a result throws", async () => {
    await expect(
      runServedEntry({
        served: asAppPath(served),
        entry: entry("dies.ts", `process.exit(3);`),
        args: [],
        schema: Result,
        output: () => {},
      }),
    ).rejects.toThrow("exited with code 3 without a result");
  });

  test("a served tree without the entry throws, naming it", async () => {
    await expect(
      runServedEntry({
        served: asAppPath(served),
        entry: "bin/missing.ts",
        args: [],
        schema: Result,
        output: () => {},
      }),
    ).rejects.toThrow("has no bin/missing.ts");
  });

  test("a result its schema refuses throws", async () => {
    await expect(
      runServedEntry({
        served: asAppPath(served),
        entry: entry(
          "bad.ts",
          `import { writeFileSync } from "node:fs";
writeFileSync(process.argv.at(-1), JSON.stringify({ nope: 1 }));`,
        ),
        args: [],
        schema: Result,
        output: () => {},
      }),
    ).rejects.toThrow();
  });
});
