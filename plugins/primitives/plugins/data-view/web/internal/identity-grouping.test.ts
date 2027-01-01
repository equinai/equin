import { describe, expect, test } from "bun:test";
import {
  createDateFormatter,
  DEFAULT_DATE_FORMAT_PREFS,
} from "@plugins/fields/plugins/date/plugins/format/core/testing";
import type { FieldDef, FieldValue } from "../../core";
import { IDENTITY_GROUPING } from "./identity-grouping";

/** The default date settings — no grouping under test writes a date. */
const FORMAT = createDateFormatter(DEFAULT_DATE_FORMAT_PREFS);

/** The section keys a partition would render, in ascending ordinal order. */
function sectionKeys(
  values: readonly FieldValue[],
  field: Partial<FieldDef<unknown>> = {},
): string[] {
  const bucket = IDENTITY_GROUPING.plan({
    now: 0,
    format: FORMAT,
    values,
    field: { id: "f", label: "F", ...field } as FieldDef<unknown>,
  });
  const byKey = new Map<string, number>();
  for (const v of values) {
    const b = bucket(v)!;
    if (!byKey.has(b.key)) byKey.set(b.key, b.order);
  }
  return [...byKey].sort(([, a], [, b]) => a - b).map(([k]) => k);
}

describe("IDENTITY_GROUPING", () => {
  test("orders sections by value", () => {
    expect(sectionKeys(["b", "c", "a", "b"])).toEqual(["a", "b", "c"]);
  });

  test("an ordinal field orders them by its declared order, unlisted values last", () => {
    expect(
      sectionKeys(["zzz", "low", "high", "mid", "aaa"], {
        valueOrder: ["low", "mid", "high"],
      }),
    ).toEqual(["low", "mid", "high", "aaa", "zzz"]);
  });

  test("options a person arranged (`optionOrder`) order them, unlisted values last", () => {
    const options = [
      { value: "rock", label: "Rock" },
      { value: "ambient", label: "Ambient" },
    ];
    const arranged = { options, optionOrder: "manual" } as const;
    expect(
      sectionKeys(["zydeco", "ambient", "blues", "rock"], arranged),
    ).toEqual(["rock", "ambient", "blues", "zydeco"]);
    // Read options say it too, and without the word they say nothing.
    expect(
      sectionKeys(["ambient", "rock"], {
        optionOrder: "manual",
        optionsResult: { status: "ready", options },
      }),
    ).toEqual(["rock", "ambient"]);
    expect(sectionKeys(["rock", "ambient"], { options })).toEqual([
      "ambient",
      "rock",
    ]);
    const field = { id: "f", label: "F", options };
    expect(
      IDENTITY_GROUPING.ownOrder({ ...field, optionOrder: "manual" }),
    ).toBe("manual");
    expect(IDENTITY_GROUPING.ownOrder(field)).toBe("value");
  });

  test("a section takes its option's picture (an artist's avatar)", () => {
    const bucket = IDENTITY_GROUPING.plan({
      now: 0,
      format: FORMAT,
      values: ["a"],
      field: {
        id: "f",
        label: "F",
        options: [{ value: "a", label: "A", image: "https://x/a.jpg" }],
      } as FieldDef<unknown>,
    });
    expect(bucket("a")!.image).toBe("https://x/a.jpg");
  });
});
