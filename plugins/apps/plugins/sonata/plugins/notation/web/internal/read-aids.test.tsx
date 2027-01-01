import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SheetLine } from "../sheet-line";
import type { SheetPointer, SheetReading } from "../sheet-reading";
import { readAids } from "./read-aids";

const line = (index: number) => ({ index }) as SheetLine;
const place = { line: line(2), x: 0, y: 0 };
const keys = { kind: "signature", x: 0, fifths: 1 } as const;
const tip = (content: string, x = 0): SheetReading["tip"] => ({
  content,
  x,
  align: "center",
  above: "line",
});
const says = (id: string, reading: SheetReading | null) => ({
  id,
  read: () => reading,
});

test("the first aid that answers is the one", () => {
  const first = { id: "a", tip: tip("a") };
  expect(
    readAids(
      [says("x", null), says("a", first), says("b", { id: "b", keys })],
      place,
    ),
  ).toBe(first);
});

test("a sign's words come first, the notes by it are named and lit", () => {
  const read = readAids(
    [
      says("sign", {
        id: "sign",
        beside: true,
        tip: tip("the sign", 7),
        under: () => <rect />,
      }),
      says("notes", {
        id: "notes",
        everyLine: true,
        keys,
        tip: tip("the notes", 9),
        under: () => <path />,
      }),
      says("last", { id: "last", tip: tip("never") }),
    ],
    place,
  )!;
  expect(read.id).toBe('["sign","notes"]');
  expect(read.keys).toBe(keys);
  expect(read.tip?.x).toBe(7);
  expect(renderToStaticMarkup(<>{read.tip?.content}</>)).toMatch(
    /the sign.*the notes/,
  );
  // The sign is on one line, whatever the notes light elsewhere.
  const drawn = (on: number) =>
    renderToStaticMarkup(<svg>{read.under?.(line(on))}</svg>);
  expect(drawn(2)).toBe("<svg><rect></rect><path></path></svg>");
  expect(drawn(1)).toBe("<svg><path></path></svg>");
});

test("the aids after are told that the sign is explained", () => {
  const asked: [string, boolean][] = [];
  const listen = (id: string, reading: SheetReading | null) => ({
    id,
    read: (at: SheetPointer) => {
      asked.push([id, at.explained]);
      return reading;
    },
  });
  readAids(
    [
      listen("before", null),
      listen("sign", { id: "sign", beside: true }),
      listen("after", null),
    ],
    place,
  );
  expect(asked).toEqual([
    ["before", false],
    ["sign", false],
    ["after", true],
  ]);
});
