import { afterEach, describe, expect, it } from "bun:test";
import {
  createReadSetRepo,
  runCheckOver,
  type ReadSetRepo,
} from "@plugins/framework/plugins/tooling/plugins/checks/core/testing";
import type {
  Exemptions,
  SharedPart,
} from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import { localPartTried } from "./local-part-tried";
import { noHandBuiltShape } from "./no-hand-built-shape";

// One manifest entry.
type Exemption = Exemptions[number];

// A real plugin's path, so the fixture paths resolve for plugin-refs-resolve.
const PLUGIN = "plugins/primitives/plugins/networking";
const NESTED = `${PLUGIN}/plugins/background-loads`;

const GRID = ".a { display: grid; grid-template-columns: 1fr 2fr; }";
const SIDEWAYS = ".b { overflow-x: auto; }";
const REVEAL = ".c { opacity: 0; } .row:hover .c { opacity: 1; }";

const repos: ReadSetRepo[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.dispose();
});

/** Both hand-built-shape checks' verdicts over one plugin with this file and manifest. */
async function verdicts(
  file: string,
  text: string,
  entries: readonly Exemption[],
) {
  return verdictsOver({
    [`${PLUGIN}/${file}`]: text,
    [`${PLUGIN}/exempt/index.ts`]: manifestOf(entries),
  });
}

const manifestOf = (entries: readonly Exemption[]) =>
  `export default ${JSON.stringify(entries)};\n`;

/** The same over any files, by repo path. */
async function verdictsOver(files: Record<string, string>) {
  const repo = await createReadSetRepo("hand-built-shape-", files);
  repos.push(repo);
  return {
    shape: await runCheckOver(noHandBuiltShape, repo),
    tried: await runCheckOver(localPartTried, repo),
  };
}

const localPart = (
  rule: Exemption["rule"],
  file: string,
  parts: readonly [SharedPart, ...SharedPart[]],
): Exemption => {
  const [first, ...rest] = parts;
  return {
    rule,
    paths: [file],
    kind: "local-part",
    part: "Picture",
    tried: [
      { part: first, lacks: "l" },
      ...rest.map((part) => ({ part, lacks: "l" })),
    ],
    reason: "r",
  };
};

/** The new entries a hint prints, parsed as printed, with their manifests. */
const printedInto = (hint: string | undefined) =>
  [...(hint ?? "").matchAll(/^\s*in (\S+), add: (\{.*\})$/gm)].map((m) => ({
    manifest: m[1]!,
    entry: JSON.parse(m[2]!) as Exemption,
  }));
const printedEntries = (hint: string | undefined): Exemption[] =>
  printedInto(hint).map((p) => p.entry);

const debtFor = (rule: "css:no-hand-built-shape:grid"): Exemption => ({
  rule,
  paths: ["web/x.css"],
  kind: "debt",
  task: "task-1",
  reason: "r",
});

describe("the exemption the hint suggests is one the check accepts", () => {
  const sheets: readonly (readonly [string, string, string])[] = [
    ["a grid", "web/x.css", GRID],
    ["a sideways scroller", "web/x.css", SIDEWAYS],
    ["a hover reveal", "web/x.css", REVEAL],
    ["all three in a stylesheet", "web/x.css", GRID + SIDEWAYS + REVEAL],
    [
      "a CSS string beside a grid in class names",
      "web/x.tsx",
      `const css = "${SIDEWAYS}";\nexport const X = () => <div className="grid grid-cols-2" />;\n`,
    ],
    [
      "all three in a module's CSS string",
      "web/styles.ts",
      `export const CSS = \`${GRID}\n${SIDEWAYS}\n${REVEAL}\`;\n`,
    ],
  ];
  for (const [name, file, text] of sheets) {
    it(name, async () => {
      const { shape } = await verdicts(file, text, []);
      if (shape.ok) throw new Error("the fixture hand-builds nothing");
      // The entries as the hint prints them, never rebuilt here.
      const suggested = printedEntries(shape.hint);
      expect(suggested).toHaveLength(1);
      expect(await verdicts(file, text, suggested)).toEqual({
        shape: { ok: true },
        tried: { ok: true },
      });
    });
  }
});

it("names the manifest each entry goes in, a nested plugin's its own", async () => {
  const files = {
    [`${PLUGIN}/web/x.css`]: GRID,
    [`${NESTED}/web/x.css`]: GRID,
  };
  const { shape } = await verdictsOver(files);
  const printed = printedInto(shape.ok ? "" : shape.hint);
  expect(printed.map((p) => p.manifest).sort()).toEqual([
    `${PLUGIN}/exempt/index.ts`,
    `${NESTED}/exempt/index.ts`,
  ]);
  const manifests = Object.fromEntries(
    printed.map((p) => [p.manifest, manifestOf([p.entry])]),
  );
  expect(await verdictsOver({ ...files, ...manifests })).toEqual({
    shape: { ok: true },
    tried: { ok: true },
  });
});

describe("what else the check accepts, and what it reports", () => {
  const ALL = [
    "primitives/css/grid",
    "primitives/css/scroll",
    "primitives/hover-reveal",
  ] as const;

  it("accepts an entry per shape, each one counted as used", async () => {
    const text = GRID + SIDEWAYS + REVEAL;
    const entries = (["grid", "sideways-scroll", "hover-reveal"] as const).map(
      (id) => localPart(`css:no-hand-built-shape:${id}`, "web/x.css", ALL),
    );
    expect(await verdicts("web/x.css", text, entries)).toEqual({
      shape: { ok: true },
      tried: { ok: true },
    });
  });

  it("accepts a spacing rule's local part naming the part", async () => {
    const spacing = localPart(
      "surface-parts:no-spacing-in-feature-css",
      "web/x.css",
      ["primitives/css/grid"],
    );
    expect(await verdicts("web/x.css", GRID, [spacing])).toEqual({
      shape: { ok: true },
      tried: { ok: true },
    });
  });

  it("reports an entry beside a spacing rule's claim: a local part or a debt", async () => {
    const spacing = localPart(
      "surface-parts:no-spacing-in-feature-css",
      "web/x.css",
      ["primitives/css/grid"],
    );
    const rule = "css:no-hand-built-shape:grid";
    for (const extra of [
      localPart(rule, "web/x.css", ["primitives/css/grid"]),
      debtFor(rule),
    ]) {
      const { shape } = await verdicts("web/x.css", GRID, [spacing, extra]);
      expect(shape.ok ? "" : shape.message).toContain("suppressed nothing");
    }
  });

  it("reports an entry whose file no longer builds the shape", async () => {
    const stale = localPart("css:no-hand-built-shape:grid", "web/x.css", [
      "primitives/css/grid",
    ]);
    const { shape } = await verdicts("web/x.css", ".a { color: red; }", [
      stale,
    ]);
    expect(shape.ok ? "" : shape.message).toContain("suppressed nothing");
  });

  it("refuses a shape the file's local part does not name, and says to add it there", async () => {
    const text = GRID + SIDEWAYS;
    const rule = "css:no-hand-built-shape:grid";
    const grid = localPart(rule, "web/x.css", ["primitives/css/grid"]);
    const { shape } = await verdicts("web/x.css", text, [grid]);
    if (shape.ok) throw new Error("the sideways scroller passed");
    expect(shape.message).toContain("a sideways scroller");
    expect(shape.message).not.toContain("suppressed nothing");
    const added = /entry for css:no-hand-built-shape:grid: (\{.*\})$/m.exec(
      shape.hint ?? "",
    );
    const { part } = JSON.parse(added![1]!) as { part: SharedPart };
    const extended = localPart(rule, "web/x.css", [
      "primitives/css/grid",
      part,
    ]);
    expect(await verdicts("web/x.css", text, [extended])).toEqual({
      shape: { ok: true },
      tried: { ok: true },
    });
  });

  it("extends another rule's local part and drops this check's beside it", async () => {
    const text = GRID + SIDEWAYS;
    const spacing = "surface-parts:no-spacing-in-feature-css";
    const own = "css:no-hand-built-shape:grid";
    const { shape } = await verdicts("web/x.css", text, [
      localPart(spacing, "web/x.css", ["primitives/css/card"]),
      localPart(own, "web/x.css", ["primitives/css/grid"]),
    ]);
    const hint = shape.ok ? "" : (shape.hint ?? "");
    expect(printedEntries(hint)).toEqual([]);
    expect(hint).toContain(`web/x.css's entry for ${spacing}: `);
    expect(hint).not.toContain(`web/x.css's entry for ${own}: `);
    expect(hint).toContain(`web/x.css from the local-part entry for ${own}`);
    // What that leaves: the spacing entry alone, naming both parts.
    const left = localPart(spacing, "web/x.css", [
      "primitives/css/card",
      "primitives/css/grid",
      "primitives/css/scroll",
    ]);
    expect(await verdicts("web/x.css", text, [left])).toEqual({
      shape: { ok: true },
      tried: { ok: true },
    });
  });

  it("suggests a local part that takes over the file's debt for another shape", async () => {
    const text = GRID + SIDEWAYS;
    const rule = "css:no-hand-built-shape:grid";
    const { shape } = await verdicts("web/x.css", text, [debtFor(rule)]);
    const hint = shape.ok ? "" : shape.hint;
    expect(hint).toContain(`web/x.css from the debt entry for ${rule}`);
    expect(await verdicts("web/x.css", text, printedEntries(hint))).toEqual({
      shape: { ok: true },
      tried: { ok: true },
    });
  });

  it("suggests a new entry, not extending one for a shape the file lost", async () => {
    const stale = localPart("css:no-hand-built-shape:grid", "web/x.css", [
      "primitives/css/grid",
    ]);
    const { shape } = await verdicts("web/x.css", SIDEWAYS, [stale]);
    if (shape.ok) throw new Error("the stale entry passed");
    expect(shape.message).toContain("suppressed nothing");
    const printed = printedEntries(shape.hint);
    expect(printed).toHaveLength(1);
    expect(await verdicts("web/x.css", SIDEWAYS, printed)).toEqual({
      shape: { ok: true },
      tried: { ok: true },
    });
  });

  it("holds a module's local part to the shapes its CSS strings build", async () => {
    const entry = localPart("css:no-hand-built-shape:grid", "web/styles.ts", [
      "primitives/css/scroll",
    ]);
    const { tried } = await verdicts(
      "web/styles.ts",
      `export const CSS = "${GRID}";\n`,
      [entry],
    );
    expect(tried.ok ? "" : tried.message).toContain("primitives/css/grid");
  });
});
