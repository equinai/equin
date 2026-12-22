import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BoxOsRead } from "./facts";
import { boxOsFailureWords, nextFailing } from "./failing";
import { parseBoxOsProbe } from "./probe";

const facts = parseBoxOsProbe(
  readFileSync(
    join(import.meta.dir, "probe.public-server-2026-12-08.txt"),
    "utf8",
  ),
);
const good: BoxOsRead = { kind: "read", facts, scope: "no-site" };
const bad = {
  kind: "unreadable",
  reason: "probe-failed",
  sshFailure: null,
  message: "raw output",
} satisfies BoxOsRead;

describe("nextFailing", () => {
  test("keeps the reading and the first failure across failures, and clears on an answer", () => {
    const first = nextFailing(
      bad,
      { checkedAt: new Date(100), read: good, failing: null },
      200,
    );
    expect(first).toEqual({
      since: 200,
      lastGood: { checkedAt: 100, facts, scope: "no-site" },
    });
    const second = nextFailing(
      bad,
      { checkedAt: new Date(200), read: bad, failing: first },
      300,
    );
    expect(second).toEqual(first);
    expect(
      nextFailing(
        good,
        { checkedAt: new Date(300), read: bad, failing: second },
        400,
      ),
    ).toBeNull();
  });

  test("a failure stored before `failing` existed dates from its own check", () => {
    expect(
      nextFailing(
        bad,
        { checkedAt: new Date(200), read: bad, failing: null },
        300,
      ),
    ).toEqual({ since: 200, lastGood: null });
    expect(nextFailing(bad, null, 300)).toEqual({ since: 300, lastGood: null });
  });
});

test("a failure's words never hold the box's raw output", () => {
  const words = boxOsFailureWords(bad);
  expect(words.text).not.toContain("raw output");
  expect(words.technical).toBe("raw output");
});
