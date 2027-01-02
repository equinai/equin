import { describe, expect, test } from "bun:test";
import {
  owedReadsWithoutFloor,
  padderCount,
  paddersWithoutOwed,
  paddersWithoutReset,
} from "./padders";

const START = "--part-out-fill-start: 0px; --part-out-edge-start: 0px;";
const END = "--part-out-fill-end: 0px; --part-out-edge-end: 0px;";
const RESET = `${START} ${END}`;

describe("paddersWithoutReset", () => {
  test("a region that publishes the padding it applies passes, and says nothing is owed in it", () => {
    const body = (edge: string, owed: string) =>
      `@utility body { padding-block: 4px; padding-inline: var(--a) var(--a); --part-out-fill-start: 0px; --part-out-fill-end: 0px; --part-out-edge-start: ${edge}; --part-out-edge-end: ${edge}; ${owed} }`;
    const OWED = "--part-owed-start: 0px; --part-owed-end: 0px;";
    expect(paddersWithoutReset(body("var(--a)", OWED))).toEqual([]);
    expect(paddersWithoutOwed(body("var(--a)", OWED))).toEqual([]);
    // A distance that is not the padding: a number of its own.
    expect(paddersWithoutReset(body("var(--b)", OWED))).toEqual(["body"]);
    // What is owed inside it is not said.
    expect(paddersWithoutOwed(body("var(--a)", ""))).toEqual(["body"]);
    // A second inline padding could override the one it publishes.
    expect(
      paddersWithoutReset(
        body("var(--a)", OWED).replace("{", "{ padding-left: 9px;"),
      ),
    ).toEqual(["body"]);
  });

  test("a region on one side says that side's own padding (its longhand)", () => {
    const group = (edge: string) =>
      `@utility group { padding-inline-start: var(--a); --part-out-fill-start: 0px; --part-out-edge-start: ${edge}; --part-owed-start: 0px; }`;
    expect(paddersWithoutReset(group("var(--a)"))).toEqual([]);
    expect(paddersWithoutReset(group("var(--b)"))).toEqual(["group"]);
  });

  test("an inline padder that resets passes", () => {
    const css = `@utility px-md { padding-left: 1rem; padding-right: 1rem; ${RESET} }`;
    expect(paddersWithoutReset(css)).toEqual([]);
    expect(padderCount(css)).toBe(1);
  });

  test("an inline padder without the reset is named", () => {
    expect(
      paddersWithoutReset(
        `@utility p-card { padding: var(--pad-card); }\n@utility pl-x { padding-inline-start: 2px; }`,
      ),
    ).toEqual(["p-card", "pl-x"]);
  });

  test("half a reset is not a reset", () => {
    expect(
      paddersWithoutReset(
        `@utility px-md { padding-inline: 1rem; --part-out-fill-start: 0px; --part-out-fill-end: 0px; }`,
      ),
    ).toEqual(["px-md"]);
  });

  test("a box that pads back what it stepped out by answers with inherit", () => {
    const KEEP =
      "--part-out-fill-start: inherit; --part-out-fill-end: inherit; --part-out-edge-start: inherit; --part-out-edge-end: inherit;";
    expect(
      paddersWithoutReset(
        `@utility at-edge { ${KEEP} margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end)); padding-inline: var(--part-out-edge-start) var(--part-out-edge-end); }`,
      ),
    ).toEqual([]);
    // The same box saying nothing: on a box that also wears a reset it would
    // read the reset.
    expect(
      paddersWithoutReset(
        `@utility silent { margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end)); padding-inline: var(--part-out-edge-start) var(--part-out-edge-end); }`,
      ),
    ).toEqual(["silent"]);
    // Pads the distance without stepping out: a padder like any other.
    expect(
      paddersWithoutReset(
        `@utility pad-only { ${KEEP} padding-inline: var(--part-out-edge-start) var(--part-out-edge-end); }`,
      ),
    ).toEqual(["pad-only"]);
    // Steps out by one number and pads back another.
    expect(
      paddersWithoutReset(
        `@utility mixed { ${KEEP} margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end)); padding-inline: var(--other-start) var(--other-end); }`,
      ),
    ).toEqual(["mixed"]);
    // A second padding declaration could override the pad.
    expect(
      paddersWithoutReset(
        `@utility twice { ${KEEP} margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end)); padding-inline: var(--part-out-edge-start) var(--part-out-edge-end); padding-left: 1rem; }`,
      ),
    ).toEqual(["twice"]);
    // A second margin declaration could undo the step out and keep the pad.
    expect(
      paddersWithoutReset(
        `@utility unstepped { ${KEEP} margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end)); padding-inline: var(--part-out-edge-start) var(--part-out-edge-end); margin-left: 0; }`,
      ),
    ).toEqual(["unstepped"]);
  });

  test("a strip whose children are a region on its padding", () => {
    const KEEP =
      "--part-out-fill-start: inherit; --part-out-fill-end: inherit; --part-out-edge-start: inherit; --part-out-edge-end: inherit;";
    const REGION =
      "--part-out-fill-start: 0px; --part-out-fill-end: 0px; --part-out-edge-start: var(--part-strip-start); --part-out-edge-end: var(--part-strip-end);";
    const STRIP = `@utility strip { ${KEEP} --part-strip-start: 1rem; --part-strip-end: 1rem; margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end)); padding-inline: var(--part-strip-start) var(--part-strip-end); }`;
    expect(
      paddersWithoutReset(
        `${STRIP}\n@layer base { :where(.strip) > * { ${REGION} } }`,
      ),
    ).toEqual([]);
    // No child rule republishes the padding.
    expect(paddersWithoutReset(STRIP)).toEqual(["strip"]);
    // The children are told a distance the strip does not pad by.
    expect(
      paddersWithoutReset(
        `${STRIP.replace("padding-inline: var(--part-strip-start) var(--part-strip-end)", "padding-inline: 2rem 2rem")}\n:where(.strip) > * { ${REGION} }`,
      ),
    ).toEqual(["strip"]);
  });

  test("a box whose children reset answers with inherit", () => {
    const KEEP =
      "--part-out-fill-start: inherit; --part-out-fill-end: inherit; --part-out-edge-start: inherit; --part-out-edge-end: inherit;";
    const ZERO =
      "--part-out-fill-start: 0px; --part-out-fill-end: 0px; --part-out-edge-start: 0px; --part-out-edge-end: 0px;";
    const ROW = `@utility row { ${KEEP} margin-inline: calc(-1 * var(--part-out-edge-start)); padding-inline: 1rem; }`;
    expect(
      paddersWithoutReset(
        `${ROW}\n@layer base { :where(.other, .row) > * { ${ZERO} } }`,
      ),
    ).toEqual([]);
    // Says inherit, and no rule resets inside it.
    expect(paddersWithoutReset(ROW)).toEqual(["row"]);
    // The child rule names another class.
    expect(
      paddersWithoutReset(`${ROW}\n:where(.other) > * { ${ZERO} }`),
    ).toEqual(["row"]);
    // The child rule is scoped (a prefix, or nested in another rule): it
    // does not reset everywhere the utility is worn.
    expect(
      paddersWithoutReset(`${ROW}\n.host :where(.row) > * { ${ZERO} }`),
    ).toEqual(["row"]);
    expect(
      paddersWithoutReset(
        `${ROW}\n@utility other { :where(.row) > * { ${ZERO} } }`,
      ),
    ).toEqual(["row"]);
    // The child rule resets one side only: the other side is unanswered.
    expect(
      paddersWithoutReset(
        `${ROW}\n:where(.row) > * { --part-out-fill-start: 0px; --part-out-edge-start: 0px; }`,
      ),
    ).toEqual(["row"]);
  });

  test("a one-sided padder answers for its own side only", () => {
    expect(
      paddersWithoutReset(
        `@utility pl-md { padding-left: 1rem; ${START} }\n@utility pr-md { padding-inline-end: 1rem; ${END} }`,
      ),
    ).toEqual([]);
    // The other side's reset does not answer for the side padded.
    expect(
      paddersWithoutReset(`@utility pl-md { padding-left: 1rem; ${END} }`),
    ).toEqual(["pl-md"]);
    // A both-sided padder with one side's reset.
    expect(
      paddersWithoutReset(`@utility px-md { padding-inline: 1rem; ${START} }`),
    ).toEqual(["px-md"]);
  });

  test("a shorthand pads the sides its values say", () => {
    // top right bottom left: the end is 0, the start pads.
    expect(
      paddersWithoutReset(
        `@utility odd { padding: 1px 0 2px calc(1px + 2px); ${START} }`,
      ),
    ).toEqual([]);
    expect(
      paddersWithoutReset(
        `@utility odd { padding: 1px 0 2px calc(1px + 2px); ${END} }`,
      ),
    ).toEqual(["odd"]);
    expect(
      paddersWithoutReset(`@utility odd { padding-inline: 0 1rem; ${END} }`),
    ).toEqual([]);
  });

  test("block-only padding and a comment about padding are not padders", () => {
    const css = `@utility py-md { padding-block: 1rem; padding-top: 1px; }\n@utility note { /* the padding: here is prose */ color: red; }`;
    expect(paddersWithoutReset(css)).toEqual([]);
    expect(padderCount(css)).toBe(0);
  });

  test("a padder that pads zero need not reset", () => {
    const css = `@utility px-none { padding-left: 0; padding-right: 0; }\n@utility p-none { padding: 0; }`;
    expect(paddersWithoutReset(css)).toEqual([]);
    expect(padderCount(css)).toBe(0);
  });

  test("the reset must sit in the block that pads", () => {
    expect(
      paddersWithoutReset(
        `@utility odd {\n  padding-inline: 1rem;\n  &:hover { ${RESET} }\n}`,
      ),
    ).toEqual(["odd"]);
    expect(
      paddersWithoutReset(
        `@utility fine {\n  color: red;\n  &[data-x] { padding-inline-start: 1rem; ${START} }\n}`,
      ),
    ).toEqual([]);
  });

  test("a padding in a nested rule belongs to its utility", () => {
    expect(
      paddersWithoutReset(
        `@utility cp-group {\n  &[data-inline] {\n    padding-inline-start: 1rem;\n  }\n}\n@utility after { color: red; }`,
      ),
    ).toEqual(["cp-group"]);
  });
});

describe("paddersWithoutOwed", () => {
  test("a padder that says nothing is owed passes, per side", () => {
    expect(
      paddersWithoutOwed(
        `@utility px-md { padding-inline: 1rem; --part-owed-start: 0px; --part-owed-end: 0px; }
         @utility pl-md { padding-left: 1rem; --part-owed-start: 0px; }`,
      ),
    ).toEqual([]);
  });

  test("a padder that says nothing about a side it pads is named", () => {
    expect(
      paddersWithoutOwed(
        `@utility px-md { padding-inline: 1rem; --part-owed-start: 0px; }
         @utility p-md { padding: 1rem; }
         @utility py-md { padding-block: 1rem; }`,
      ),
    ).toEqual(["px-md", "p-md"]);
  });

  test("room beside the content says inherit", () => {
    expect(
      paddersWithoutOwed(
        `@utility pr-room { padding-right: var(--room, 0px); --part-owed-end: inherit; }`,
      ),
    ).toEqual([]);
  });

  test("a box that pays what is owed needs the child rule that clears it", () => {
    const follower = `@utility at-text { padding-inline: var(--part-owed-start, var(--chrome-pad-x)) var(--part-owed-end, var(--chrome-pad-x)); }`;
    expect(paddersWithoutOwed(follower)).toEqual(["at-text"]);
    expect(
      paddersWithoutOwed(
        `${follower}
         @layer base { :where(.at-text, .other) > * { --part-owed-start: 0px; --part-owed-end: 0px; } }`,
      ),
    ).toEqual([]);
    // Scoped under another rule, it clears for some hosts only.
    expect(
      paddersWithoutOwed(
        `${follower}
         .host { :where(.at-text) > * { --part-owed-start: 0px; --part-owed-end: 0px; } }`,
      ),
    ).toEqual(["at-text"]);
  });

  test("a read of what is owed falls back to the chrome pad", () => {
    expect(
      owedReadsWithoutFloor(
        `.a { padding-inline: var(--part-owed-start, var(--chrome-pad-x))
               var(
                 --part-owed-end,
                 var(--chrome-pad-x)
               ); }
         /* var(--part-owed-start) in prose */
         .b { --part-owed-start: 0px; }`,
      ),
    ).toEqual([]);
    expect(
      owedReadsWithoutFloor(
        `.a { width: calc(1px + var(--part-owed-start)); margin-right: var(--part-owed-end, 0px); }`,
      ),
    ).toHaveLength(2);
  });

  test("a box that pads back what it stepped out by owes what the region did", () => {
    expect(
      paddersWithoutOwed(
        `@utility at-edge-pad {
           --part-out-fill-start: inherit; --part-out-fill-end: inherit;
           --part-out-edge-start: inherit; --part-out-edge-end: inherit;
           margin-inline: calc(-1 * var(--part-out-edge-start)) calc(-1 * var(--part-out-edge-end));
           padding-inline: var(--part-out-edge-start) var(--part-out-edge-end);
         }`,
      ),
    ).toEqual([]);
  });
});
