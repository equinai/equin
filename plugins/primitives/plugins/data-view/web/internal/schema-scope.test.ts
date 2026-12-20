import { describe, expect, it } from "bun:test";
import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import { schemaWrite, viewForSchema } from "./schema-scope";
import { canonicalViewValue } from "./canonical-view";

const row = (v: Record<string, unknown>) => v as unknown as VariantValue;

describe("viewForSchema", () => {
  it("is the row itself without a key", () => {
    const view = row({ type: "list", properties: [{ id: "a" }] });
    expect(viewForSchema(view, undefined)).toBe(view);
  });

  it("is the row itself for a schema with no override", () => {
    const view = row({ type: "list", sort: [{ fieldId: "due" }] });
    expect(viewForSchema(view, "deck-b")).toBe(view);
  });

  it("applies a schema's overrides, and only that schema's", () => {
    const view = row({
      type: "list",
      zoom: 3,
      sort: [{ fieldId: "due" }],
      filter: { kind: "group", id: "g", conjunction: "and", children: [] },
      schemas: {
        "deck-a": { properties: [{ id: "front" }], filter: null },
      },
    });
    const a = viewForSchema(view, "deck-a") as Record<string, unknown>;
    expect(a.properties).toEqual([{ id: "front" }]);
    expect("filter" in a).toBe(false);
    expect(a.sort).toEqual([{ fieldId: "due" }]);
    expect(a.zoom).toBe(3);
    expect(viewForSchema(view, "deck-a")).toBe(viewForSchema(view, "deck-a"));
    expect(viewForSchema(view, "deck-b")).toBe(view);
  });
});

describe("schemaWrite", () => {
  it("writes an override of that schema, keeping the others", () => {
    const view = row({
      type: "list",
      sort: [{ fieldId: "due" }],
      schemas: { "deck-b": { properties: [{ id: "word" }] } },
    });
    expect(
      schemaWrite("deck-a", { properties: [{ id: "front" }] })(view),
    ).toEqual(
      row({
        type: "list",
        sort: [{ fieldId: "due" }],
        schemas: {
          "deck-b": { properties: [{ id: "word" }] },
          "deck-a": { properties: [{ id: "front" }] },
        },
      }),
    );
  });

  it("clears a key the row holds with null, and nothing the row lacks", () => {
    const view = row({ type: "list", sort: [{ fieldId: "due" }] });
    expect(
      schemaWrite("a", { sort: undefined, groupBy: undefined })(view),
    ).toEqual(
      row({
        type: "list",
        sort: [{ fieldId: "due" }],
        schemas: { a: { sort: null } },
      }),
    );
  });

  it("drops an override equal to the row's own, filter ids aside", () => {
    const filter = (id: string) => ({
      kind: "group",
      id,
      conjunction: "and",
      children: [],
    });
    const view = row({
      type: "list",
      filter: filter("n1"),
      schemas: { a: { filter: null } },
    });
    expect(schemaWrite("a", { filter: filter("n2") })(view)).toEqual(
      row({ type: "list", filter: filter("n1"), schemas: undefined }),
    );
  });

  it("refuses a key that names no field", () => {
    expect(() => schemaWrite("a", { type: "table" })).toThrow(
      /not a field-bound view key/,
    );
  });
});

describe("canonicalViewValue", () => {
  it("drops filter node ids inside each schema too", () => {
    const filter = (id: string) => ({
      kind: "group",
      id,
      conjunction: "and",
      children: [],
    });
    const at = (id: string) =>
      canonicalViewValue(
        row({ type: "list", schemas: { a: { filter: filter(id) } } }),
      );
    expect(at("n1")).toEqual(at("n2"));
  });
});
