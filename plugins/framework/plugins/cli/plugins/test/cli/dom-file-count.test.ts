import { expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countingDomFiles } from "./dom-file-count";

test("counts a byte per file, live", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "dom-count-")), "done");
  const counts: number[] = [];
  let heard = (): void => {};
  const live = new Promise<void>((resolve) => (heard = resolve));
  await countingDomFiles(
    path,
    (n) => {
      counts.push(n);
      if (n === 1) heard();
    },
    async () => {
      appendFileSync(path, ".");
      await live;
      appendFileSync(path, ".");
    },
  );
  expect(counts.at(-1)).toBe(2);
});

test("where it cannot be followed, the run goes on and is counted at its end", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => {});
  const dir = join(mkdtempSync(join(tmpdir(), "dom-count-")), "missing");
  const counts: number[] = [];
  const result = await countingDomFiles(
    join(dir, "done"),
    (n) => counts.push(n),
    async () => {
      mkdirSync(dir);
      appendFileSync(join(dir, "done"), "...");
      return "passed";
    },
  );
  expect(result).toBe("passed");
  expect(counts).toEqual([3]);
  expect(errors).toHaveBeenCalledTimes(1);
  errors.mockRestore();
});
