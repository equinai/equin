import { describe, expect, it } from "bun:test";
import type { FieldDef, FieldGrouping } from "../../core";
import { IDENTITY_GROUPING } from "./identity-grouping";
import { headingFieldOf, settleProperties } from "./settle-properties";

const FIELDS: FieldDef<unknown>[] = [
  { id: "artist", label: "Artist", value: () => "Alkan" },
  { id: "saved", label: "Saved", type: "date", value: () => new Date(0) },
  { id: "tags", label: "Tags", type: "tags", values: () => ["pop"] },
];
const YEAR: FieldGrouping = {
  id: "year",
  label: "Year",
  ownOrder: () => "value",
  plan: () => () => ({ key: "2025", label: "2025", order: 0 }),
};
const resolve = (_type: string, id: string) =>
  id === "year" ? YEAR : IDENTITY_GROUPING;
const heading = (fieldId: string, groupingId = "value") =>
  headingFieldOf({ fieldId, groupingId }, FIELDS, resolve);

describe("headingFieldOf", () => {
  it("is the grouped field when each heading names one value", () => {
    expect(heading("artist")).toBe("artist");
  });

  it("is null ungrouped, by a coarser bucket, a multi-valued or a gone field", () => {
    expect(headingFieldOf(undefined, FIELDS, resolve)).toBeNull();
    expect(heading("saved", "year")).toBeNull();
    expect(heading("tags")).toBeNull();
    expect(heading("gone")).toBeNull();
  });
});

describe("settleProperties", () => {
  const list = [
    { id: "title" },
    { id: "artist", hideWhenGrouped: true as const, slot: "line2" as const },
  ];

  it("hides the field only while the headings name it", () => {
    expect(settleProperties(list, "artist")).toEqual([
      { id: "title" },
      { id: "artist", hidden: true, slot: "line2" },
    ]);
    for (const other of ["genre", null]) {
      expect(settleProperties(list, other)).toEqual([
        { id: "title" },
        { id: "artist", slot: "line2" },
      ]);
    }
  });

  it("leaves a plain entry of the grouped field drawn, and no list as none", () => {
    expect(settleProperties([{ id: "artist" }], "artist")).toEqual([
      { id: "artist" },
    ]);
    expect(settleProperties(null, "artist")).toBeNull();
  });

  it("is the stored array itself when nothing in it is conditional", () => {
    const plain = [{ id: "artist" }, { id: "title", hidden: true as const }];
    expect(settleProperties(plain, "artist")).toBe(plain);
  });
});
