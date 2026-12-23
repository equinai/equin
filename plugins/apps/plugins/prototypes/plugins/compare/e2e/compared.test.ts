import { describe, expect, test } from "bun:test";
import { measureCompared, standings } from "./compared";
import { matchTrees } from "./matcher";
import type { ElementTree, NodeLook, NodeRole, TreeNode } from "./tree";
import { DEFAULT_TOLERANCE } from "./values";
import { judgePairs } from "./verdicts";

type Spec = {
  role?: NodeRole;
  words?: string;
  sig: string;
  box: [number, number, number, number];
  type?: number;
  radius?: number;
  offScreen?: true;
  glyph?: string;
  border?: number;
  decided?: true;
  kids?: Spec[];
};

const look = (s: Spec): NodeLook => ({
  radius: s.radius ?? 0,
  fill: null,
  ownFill: null,
  fillImage: false,
  border:
    s.radius === undefined
      ? null
      : { width: s.border ?? 1, color: { css: "#000", rgba: [0, 0, 0, 1] } },
  shadow: false,
  padding: [0, 0, 0, 0],
  gap: null,
  flowKids: 0,
  ink: null,
  type:
    s.type === undefined
      ? null
      : {
          size: s.type,
          weight: 400,
          lineHeight: s.type,
          family: "Inter",
          tracking: 0,
          case: "none",
        },
});

function tree(root: Spec): ElementTree {
  const nodes: TreeNode[] = [];
  const kinds: string[] = [];
  const emit = (s: Spec, parent: number | null): void => {
    const role = s.role ?? "group";
    const [x, y, w, h] = s.box;
    const draws = role === "group" ? [] : [role];
    if (draws.length > 0 && !kinds.includes(s.sig)) kinds.push(s.sig);
    const id = nodes.length;
    nodes.push({
      id,
      parent,
      role,
      el: s.sig,
      names: s.words ? [{ from: "words", text: s.words }] : [],
      draws,
      sig: s.sig,
      box: { x, y, w, h },
      look: look(s),
      ...(draws.length > 0 ? { kind: kinds.indexOf(s.sig) } : {}),
      ...(s.glyph ? { glyph: s.glyph } : {}),
      ...(s.decided ? { decided: { selector: s.sig, root: true } } : {}),
      ...(s.offScreen ? { offScreen: true as const } : {}),
    });
    for (const k of s.kids ?? []) emit(k, id);
  };
  emit(root, null);
  return { view: { w: 1000, h: 800 }, areas: [], nodes, kinds };
}

/** A list of rows, each a title and what `extra` adds to it. */
const list = (words: string, extras: Spec[][]): ElementTree =>
  tree({
    sig: "root",
    box: [0, 0, 1000, 800],
    kids: [
      {
        sig: "list",
        box: [0, 0, 1000, 50 * extras.length],
        kids: extras.map((extra, i) => ({
          sig: "row",
          box: [0, 50 * i, 1000, 50] as Spec["box"],
          kids: [
            {
              role: "text" as const,
              sig: "title",
              words: `${words} ${String.fromCharCode(97 + i).repeat(3)}`,
              type: 14,
              box: [0, 50 * i, 300, 17] as Spec["box"],
            },
            ...extra.map((e) => ({
              ...e,
              box: [
                e.box[0],
                50 * i + e.box[1],
                e.box[2],
                e.box[3],
              ] as Spec["box"],
            })),
          ],
        })),
      },
    ],
  });

const artist = (size: number, words: string): Spec => ({
  role: "text",
  sig: "artist",
  words,
  type: size,
  box: [0, 20, 200, 15],
});
const chip: Spec = {
  role: "box",
  sig: "chip",
  radius: 6,
  box: [600, 10, 60, 20],
};

function run(mock: ElementTree, app: ElementTree) {
  const result = matchTrees({ mock, app });
  const verdicts = judgePairs({ result, mock, app, tol: DEFAULT_TOLERANCE });
  return {
    result,
    verdicts,
    mock: measureCompared({ tree: mock, side: "mock", result, verdicts }),
    app: measureCompared({ tree: app, side: "app", result, verdicts }),
  };
}

describe("a repeated group is compared for every look its members draw", () => {
  test("an artist line the first row lacks is compared, and its type difference is said", () => {
    const mock = list("song", [
      [],
      [],
      [artist(12, "ann")],
      [artist(12, "bob")],
    ]);
    const app = list("track", [
      [],
      [artist(10, "cid")],
      [],
      [artist(10, "dan")],
    ]);
    const { result, verdicts, mock: m, app: a } = run(mock, app);
    expect(result.groups[0]!.also.length).toBe(1);
    // Its type alone: which row was compared, so where it sits, is content.
    expect(verdicts.flatMap((v) => v.differences.map((d) => d.what))).toEqual([
      "size 12 → 10, line height 12 → 10",
    ]);
    expect([...m.unmeasured, ...a.unmeasured]).toEqual([]);
    expect(m.areas[0]).toMatchObject({ elements: 6, compared: 3, stands: 3 });
  });

  test("rows drawing the same looks are one pair: nothing more to compare", () => {
    const mock = list("song", [
      [artist(12, "eve")],
      [artist(12, "ann")],
      [artist(12, "bob")],
    ]);
    const app = list("track", [
      [artist(12, "eve")],
      [artist(12, "ann")],
      [artist(12, "bob")],
    ]);
    expect(run(mock, app).result.groups[0]!.also).toEqual([]);
  });

  test("a chip no app row draws is missing, not unmeasured", () => {
    const mock = list("song", [[], [], [chip], [chip]]);
    const app = list("track", [[], [], []]);
    const { result, mock: m } = run(mock, app);
    expect(result.missing.map((l) => mock.nodes[l.id]!.sig)).toEqual(["chip"]);
    expect(m.reported).toEqual(["chip"]);
    expect(m.unmeasured).toEqual([]);
    expect(m.areas[0]!.reported).toBe(2);
  });
});

describe("a further member is compared as the thing it is", () => {
  const icon = (glyph: string): Spec => ({
    role: "icon",
    sig: "svg",
    glyph,
    box: [700, 10, 16, 16],
  });

  test("another icon in the same place is another look", () => {
    const mock = list("song", [
      [icon("heart")],
      [icon("heart")],
      [icon("heart")],
    ]);
    const app = list("track", [
      [icon("heart")],
      [icon("heart")],
      [icon("trash")],
    ]);
    const { verdicts } = run(mock, app);
    expect(verdicts.flatMap((v) => v.differences.map((d) => d.what))).toEqual([
      "heart → trash",
    ]);
  });

  test("it pairs with the member saying the same words", () => {
    const mock = list("song", [[], [artist(12, "ann")], [artist(12, "bob")]]);
    const app = list("track", [
      [],
      [],
      [artist(10, "bob")],
      [{ ...artist(10, "ann"), radius: 4 }, chip],
    ]);
    const { result } = run(mock, app);
    const words = (t: ElementTree, id: number) =>
      t.nodes.filter((n) => n.parent === id).map((n) => n.names[0]?.text);
    for (const x of result.groups[0]!.also)
      expect(words(mock, x.mock)[1]).toBe(words(app, x.app)[1]!);
  });

  test("a group inside it, settled by its own title, stays settled", () => {
    const shelf = (name: string, y: number, extra: Spec[]): Spec => ({
      sig: "shelf",
      box: [0, y, 1000, 100],
      kids: [
        {
          role: "button",
          sig: "head",
          words: name,
          box: [0, y, 900, 60],
          kids: [0, 1, 2, 3, 4].map((i) => ({
            role: "box" as const,
            sig: "tile",
            radius: 4,
            box: [100 * i, y + 20, 80, 30] as Spec["box"],
          })),
        },
        ...extra.map((e) => ({
          ...e,
          box: [e.box[0], y + e.box[1], e.box[2], e.box[3]] as Spec["box"],
        })),
      ],
    });
    const page = (): ElementTree =>
      tree({
        sig: "root",
        box: [0, 0, 1000, 800],
        kids: [
          {
            sig: "list",
            box: [0, 0, 1000, 400],
            kids: ["Alpha", "Beta", "Gamma", "Delta"].map((n, i) =>
              shelf(n, 100 * i, i === 2 ? [chip] : []),
            ),
          },
        ],
      });
    const { result, mock, app } = run(page(), page());
    expect([...result.missing, ...result.extra]).toEqual([]);
    expect([...mock.unmeasured, ...app.unmeasured]).toEqual([]);
  });
});

describe("a box drawn by two elements of the same size", () => {
  const card = (inner: Spec[]): ElementTree =>
    tree({
      sig: "root",
      box: [0, 0, 1000, 800],
      kids: [
        {
          role: "box",
          sig: "card",
          words: "Card",
          radius: 6,
          box: [0, 0, 300, 200],
          kids: inner,
        },
      ],
    });
  test("what the inner one paints is compared too", () => {
    const { verdicts } = run(
      card([]),
      card([
        {
          role: "box",
          sig: "ring",
          radius: 20,
          border: 4,
          box: [0, 0, 300, 200],
        },
      ]),
    );
    expect(verdicts.flatMap((v) => v.differences.map((d) => d.what))).toContain(
      "radius 6 → 20",
    );
  });
});

describe("what nothing looked at is named", () => {
  // Every app row but the compared one is ten times the height: none is the
  // same part as a mock row, so the chip has no pair to be judged in.
  const mock = list("song", [[], [], [chip]]);
  const app = list("track", [[], [], []]);
  for (const n of app.nodes) if (n.sig === "row" && n.box.y > 0) n.box.h = 500;

  test("the kind is unmeasured, in its area", () => {
    const { mock: m } = run(mock, app);
    expect(m.unmeasured).toEqual(["chip"]);
    expect(m.areas[0]!.unmeasured).toEqual([
      { node: mock.nodes.find((n) => n.sig === "chip")!.id, count: 1 },
    ]);
  });

  test("not when no pixel of it is on screen", () => {
    const hidden = list("song", [[], [], [{ ...chip, offScreen: true }]]);
    expect(run(hidden, app).mock.unmeasured).toEqual([]);
  });

  test("not when a decision covers it", () => {
    const decided = list("song", [[], [], [{ ...chip, decided: true }]]);
    expect(run(decided, app).mock.areas[0]!.unmeasured).toEqual([]);
  });

  test("a pin measures it", () => {
    const other = list("track", [[], [], [chip]]);
    for (const n of other.nodes)
      if (n.sig === "row" && n.box.y > 0) n.box.h = 500;
    const at = (t: ElementTree) => t.nodes.find((n) => n.sig === "chip")!.id;
    const result = matchTrees({
      mock,
      app: other,
      corrections: [{ mock: at(mock), app: at(other), split: false }],
    });
    const verdicts = judgePairs({
      result,
      mock,
      app: other,
      tol: DEFAULT_TOLERANCE,
    });
    expect(
      standings({ tree: mock, side: "mock", result, verdicts })[at(mock)],
    ).toBe("compared");
  });

  test("a pair whose look was not read compares nothing", () => {
    const bare = list("song", [[], [], []]);
    for (const n of bare.nodes) delete n.look;
    const { mock: m } = run(bare, list("track", [[], [], []]));
    expect(m.areas[0]).toMatchObject({ compared: 0, stands: 0 });
    expect(m.unmeasured).toEqual(["title"]);
  });
});

describe("the page's own fill", () => {
  const page = (
    rgba: [number, number, number, number],
    wrapper?: Partial<NodeLook>,
  ): ElementTree => {
    const words: Spec = {
      role: "text",
      sig: "words",
      words: "Hello",
      box: [0, 0, 100, 20],
    };
    const t = tree({
      sig: "root",
      box: [0, 0, 1000, 800],
      kids: wrapper
        ? [
            {
              role: "box",
              sig: "wrapper",
              box: [0, 0, 1000, 800],
              kids: [words],
            },
          ]
        : [words],
    });
    t.areas = [
      {
        name: "page",
        element: "body",
        floating: false,
        x: 0,
        y: 0,
        width: 1000,
        height: 800,
        reach: 800,
      },
    ];
    t.nodes[0]!.look = {
      ...t.nodes[0]!.look!,
      ownFill: { css: `rgb(${rgba.join(" ")})`, rgba },
    };
    if (wrapper) t.nodes[1]!.look = { ...t.nodes[1]!.look!, ...wrapper };
    return t;
  };
  test("differs: said once, on the page", () => {
    const { verdicts } = run(page([0, 0, 0, 1]), page([255, 255, 255, 1]));
    const v = verdicts.find((x) => x.how === "root")!;
    expect(v.area).toBe("page");
    expect(v.differences.map((d) => d.aspect)).toEqual(["colour"]);
  });
  test("the same: a pair with no difference", () => {
    const { verdicts } = run(page([0, 0, 0, 1]), page([0, 0, 0, 1]));
    expect(verdicts.find((x) => x.how === "root")!.differences).toEqual([]);
  });
  const said = (app: ElementTree) =>
    run(page([255, 255, 255, 1]), app)
      .verdicts.find((x) => x.how === "root")!
      .differences.map((d) => d.what);
  test("a faint layer over it is blended, not compared alone", () => {
    const veil = {
      css: "",
      rgba: [0, 0, 0, 0.01] as [number, number, number, number],
    };
    expect(
      said(page([255, 255, 255, 1], { fill: veil, ownFill: veil })),
    ).toEqual([]);
  });
  test("a gradient over it is said", () => {
    expect(said(page([255, 255, 255, 1], { fillImage: true }))).toEqual([
      "page paint a plain fill → image fill",
    ]);
  });
});
