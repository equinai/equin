import { expect, test } from "bun:test";
import { tmpChurnLines, watchTmpChurn } from "./tmp-churn";

const entry = (label: string, paths: number) => ({
  label,
  paths,
  events: paths * 2,
});

test("shows the five heaviest and folds the rest into one line", () => {
  const entries = [9, 8, 7, 6, 5, 4, 3].map((p) =>
    entry(`f${p}.test.ts`, p * 1000),
  );
  const lines = tmpChurnLines({
    entries,
    complete: true,
    dropped: false,
    flushMs: 900,
  });
  expect(lines.filter((l) => l.includes(".test.ts"))).toHaveLength(5);
  expect(lines[2]).toContain("18,000 events (9,000 paths)");
  expect(lines[2]).toContain("f9.test.ts");
  expect(
    lines.some((l) => l.includes("14,000 events across 2 more files")),
  ).toBe(true);
  expect(lines.some((l) => l.includes("incomplete"))).toBe(false);
});

test("says the counts are lower bounds when fseventsd is behind", () => {
  const lines = tmpChurnLines({
    entries: [],
    complete: false,
    dropped: false,
    flushMs: 10_000,
  });
  expect(lines.some((l) => l.includes("none"))).toBe(true);
  expect(
    lines.some((l) => l.includes("after 10 s") && l.includes("lower bounds")),
  ).toBe(true);
});

test("a root that cannot be watched is said, not thrown", async () => {
  if (process.platform !== "darwin") return;
  // A file: no directory to subscribe to.
  const started = await watchTmpChurn(import.meta.path);
  expect(started.kind).toBe("uncounted");
});
