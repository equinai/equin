import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) =>
  readFileSync(join(import.meta.dir, path), "utf8");

describe("top strip", () => {
  // CSS cannot import the constant: the strip turns narrow exactly where the
  // sidebar turns into the icon rail, so the two spellings must agree.
  test("its narrow form starts at the sidebar rail's threshold", () => {
    const rail = read(
      "../../../css/plugins/ui-kit/web/components/sidebar-rail.ts",
    ).match(/SIDEBAR_RAIL_BELOW_PX = (\d+);/);
    const strip = read("top-strip.css").match(
      /@container sidebar-surface \(width < (\d+)px\)/,
    );
    expect(rail).not.toBeNull();
    expect(strip?.[1]).toBe(rail?.[1]);
  });
});
