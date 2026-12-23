import { describe, expect, test } from "bun:test";
import { callsAt, descriptionOf, partsDrawnWith } from "./call-sites";

const SRC = `import { IconButton as Round } from "@plugins/primitives/plugins/icon-button/web";
import * as Kit from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Seek } from "./seek";
export const Bar = () => (
  <div className="flex gap-2">
    <Round icon={play} label="Play" />
    <Kit.Button variant="link">
      <h2>Title</h2>
    </Kit.Button>
    <Seek {...props} gap="sm" />
  </div>
);
`;
const SEEK = `import { Slider } from "@plugins/primitives/plugins/slider/web";
export const Seek = () => <Slider />;`;
const at = (line: number, name = "Bar") =>
  callsAt(SRC, { name, file: "bar.tsx", line: String(line) }, (spec) =>
    spec === "./seek" ? [{ file: "seek.tsx", src: SEEK }] : null,
  );

describe("the JSX an owner stamp names", () => {
  test("a shared part, by the name it is imported under", () => {
    expect(at(6)).toEqual([
      {
        tag: "Round",
        part: "primitives/icon-button",
        passes: ["icon", "label"],
        draws: [],
        children: "none",
        statesGap: false,
      },
    ]);
  });
  test("the app's own component is no shared part", () => {
    expect(at(10)[0]).toMatchObject({
      tag: "Seek",
      part: null,
      draws: ["primitives/slider"],
      statesGap: true,
    });
  });
  test("what a call writes between its tags: words, or elements", () => {
    const kids = (jsx: string) =>
      callsAt(
        `const A = () => ${jsx};`,
        { name: "A", file: "a.tsx", line: "1" },
        () => null,
      )[0]!.children;
    expect(kids("<B>{n} songs</B>")).toBe("words");
    expect(kids("<B>{on ? <Icon /> : null}</B>")).toBe("elements");
    expect(kids("<B> </B>")).toBe("none");
  });
  test("what the build never stamps is no call: a plain element, a dotted tag", () => {
    expect(at(5)).toEqual([]);
    expect(at(7)).toEqual([]);
  });
  test("a line whose call sits in another component is another source", () => {
    expect(at(6, "Footer")).toEqual([]);
    expect(at(6, "")).toHaveLength(1);
  });
  test("a line where no call opens answers none", () => {
    expect(at(2)).toEqual([]);
    expect(at(9)).toEqual([]);
    expect(at(99)).toEqual([]);
  });
});

test("the shared parts a source draws with", () => {
  expect(partsDrawnWith(SRC, "bar.tsx")).toEqual([
    "Round (primitives/icon-button)",
    "Kit.Button (primitives/css/ui-kit)",
  ]);
});

test("a barrel's description, joined or not, and none", () => {
  expect(
    descriptionOf(
      `export default { description: "A " + "b", contributions: [] }`,
    ),
  ).toBe("A b");
  expect(
    descriptionOf(
      `export default { description: "x" } satisfies PluginDefinition;`,
    ),
  ).toBe("x");
  expect(descriptionOf(`export const description = "no";`)).toBe("");
});
