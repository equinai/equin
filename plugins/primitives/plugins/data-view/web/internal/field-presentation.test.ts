import { describe, expect, test } from "bun:test";
import type { FieldDef } from "../../core";
import {
  computeElided,
  isElidedRead,
  visibleValues,
  type FieldPresentation,
} from "./field-presentation";

interface Card {
  id: string;
  memory: string;
  rest: string | null;
}

const all = () => true;
const elide = (rows: Card[], field: FieldDef<Card>) =>
  computeElided(rows, [field as FieldDef<unknown>], all, true);
const quiet = (elided: ReadonlyMap<string, string>): FieldPresentation => ({
  presentation: "quiet",
  elided,
});

const memory: FieldDef<Card> = {
  id: "memory",
  label: "Memory",
  type: "enum",
  value: (c) => c.memory,
};
// The cell draws a resting card's rest time, else its state.
const label = (c: Card) => c.rest ?? c.memory;
const drawn: FieldDef<Card> = {
  ...memory,
  cell: label,
  drawnValue: label,
};

const RESTING: Card[] = [
  { id: "1", memory: "resting", rest: "2 days" },
  { id: "2", memory: "resting", rest: "5 days" },
  { id: "3", memory: "resting", rest: "9 days" },
  { id: "4", memory: "new", rest: null },
];
const READY: Card[] = [
  { id: "1", memory: "ready", rest: null },
  { id: "2", memory: "ready", rest: null },
  { id: "3", memory: "ready", rest: null },
  { id: "4", memory: "resting", rest: "2 days" },
];

describe("computeElided", () => {
  test("leaves out a chip value most rows share", () => {
    expect([...elide(RESTING, memory)]).toEqual([["memory", "resting"]]);
  });

  test("a field with its own cell and no drawnValue is never left out", () => {
    expect(elide(READY, { ...memory, cell: label }).size).toBe(0);
    expect(
      elide(READY, {
        id: "tags",
        label: "Tags",
        type: "tags",
        values: () => ["x"],
        cell: (c) => c.id,
      }).size,
    ).toBe(0);
  });

  test("a field drawing itself is compared by what it draws, not its value", () => {
    // Most cards resting, each its own rest time: nothing shared is drawn.
    expect(elide(RESTING, drawn).size).toBe(0);
    // Most cards ready: "ready" is drawn on most rows and left out.
    const elided = elide(READY, drawn);
    expect([...elided]).toEqual([["memory", "ready"]]);
    const p = quiet(elided);
    expect(isElidedRead(p, drawn as FieldDef<unknown>, READY[0])).toBe(true);
    expect(isElidedRead(p, drawn as FieldDef<unknown>, READY[3])).toBe(false);
  });

  test("a multi-valued field drawing itself is left out whole, never per value", () => {
    const tags: FieldDef<Card> = {
      id: "tags",
      label: "Tags",
      type: "tags",
      values: (c) => [c.memory, "x"],
      cell: (c) => c.memory,
      drawnValue: (c) => c.memory,
    };
    const p = quiet(elide(READY, tags));
    expect([...p.elided]).toEqual([["tags", "ready"]]);
    const f = tags as FieldDef<unknown>;
    expect(isElidedRead(p, f, READY[0])).toBe(true);
    expect(visibleValues(p, f, ["ready", "x"])).toEqual(["ready", "x"]);
  });

  test("drawnValue on a field drawn by its type's cell throws", () => {
    expect(() => elide(READY, { ...memory, drawnValue: label })).toThrow(
      /declares drawnValue but draws no cell/,
    );
  });
});
