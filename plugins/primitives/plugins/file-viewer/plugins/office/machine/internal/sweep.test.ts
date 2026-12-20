import { expect, test } from "bun:test";
import { SOURCE_ORPHAN_MS } from "./cache-state";
import { TMP_STALE_MS, selectEvictions } from "./sweep";

const DAY = 24 * 60 * 60 * 1000;
const now = 100 * DAY;
const k = (c: string) => c.repeat(64);

test("removes dead temp entries and orphaned sources, then expired PDFs, then the oldest past the cap", () => {
  const out = selectEvictions(
    [
      { name: ".tmp-work-a-1", bytes: 0, lastUsedMs: now - TMP_STALE_MS - 1 },
      { name: ".tmp-b-src-1", bytes: 5, lastUsedMs: now },
      {
        name: `${k("c")}.src.pptx`,
        bytes: 5,
        lastUsedMs: now - SOURCE_ORPHAN_MS - 1,
      },
      { name: `${k("d")}.src.odp`, bytes: 5, lastUsedMs: now - 1000 },
      { name: `${k("e")}.failed.json`, bytes: 1, lastUsedMs: now - 31 * DAY },
      { name: `${k("f")}.pdf`, bytes: 10, lastUsedMs: now - 3 * DAY },
      { name: `${k("0")}.pdf`, bytes: 10, lastUsedMs: now - 2 * DAY },
      { name: `${k("1")}.pdf`, bytes: 10, lastUsedMs: now - 1 * DAY },
    ],
    { nowMs: now, ttlMs: 30 * DAY, capBytes: 25 },
  );
  expect(out.map((e) => [e.name, e.reason])).toEqual([
    [".tmp-work-a-1", "stale-tmp"],
    [`${k("c")}.src.pptx`, "orphan-source"],
    [`${k("e")}.failed.json`, "ttl"],
    [`${k("f")}.pdf`, "cap"],
    [`${k("0")}.pdf`, "cap"],
  ]);
});
