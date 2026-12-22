import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { NonRetryableError } from "@plugins/infra/plugins/jobs/server";
import { readEntries, unreadableCaveat, unreadableKey } from "./read-entries";

const Row = z.object({ name: z.string(), n: z.number() });
const read = (entries: unknown[]) =>
  readEntries(entries, {
    what: "Test API",
    labelKeys: ["name", "n"],
    read: (entry) => Row.parse(entry),
  });
const good = { name: "a", n: 1 };

describe("readEntries", () => {
  it("sets odd entries aside with what they say and what was wrong", () => {
    const { rows, unreadable } = read([
      good,
      good,
      { name: "b", n: "2" },
      null,
    ]);
    expect(rows).toEqual([good, good]);
    expect(unreadable[0]!.label).toBe("b · 2");
    expect(unreadable[0]!.problem).toStartWith("n: ");
    expect(unreadable[1]!.label).toBe("an entry with no name");
  });

  it("takes a parser's NonRetryableError as the entry's problem", () => {
    const { unreadable } = readEntries([1, 2], {
      what: "Test API",
      labelKeys: [],
      read: (entry) => {
        if (entry === 2) throw new NonRetryableError("no twos");
        return entry;
      },
    });
    expect(unreadable.map((e) => e.problem)).toEqual(["no twos"]);
  });

  it("does not hide a bug in the reader as an unreadable entry", () => {
    expect(() =>
      readEntries([1, 2], {
        what: "Test API",
        labelKeys: [],
        read: () => {
          throw new TypeError("bug");
        },
      }),
    ).toThrow(TypeError);
  });

  it("throws, terminally, when most entries or the only one are unreadable", () => {
    expect(() => read([good, {}, {}])).toThrow(NonRetryableError);
    expect(() => read([{}])).toThrow("1 of its 1 entries");
  });

  it("reads an empty list as empty", () => {
    expect(read([])).toEqual({ rows: [], unreadable: [] });
  });
});

it("names a repeated entry once and counts every one", () => {
  const odd = { label: "Afro · 19:00", problem: "start: missing" };
  expect(unreadableKey([odd, odd])).toHaveLength(1);
  const caveat = unreadableCaveat([odd, odd]);
  expect(caveat).toContain("2 entries");
  expect(caveat.split("Afro · 19:00")).toHaveLength(2);
});
