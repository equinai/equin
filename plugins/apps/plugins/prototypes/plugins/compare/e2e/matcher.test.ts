import { describe, expect, test } from "bun:test";
import { matchTrees, nameKey, type MatchResult } from "./matcher";
import type { Area } from "./areas";
import type { ElementTree, NodeRole, TreeNode } from "./tree";

// A tiny tree builder: [role, label, kids] with boxes laid out by hand where they matter.
type Spec = {
  role?: NodeRole;
  words?: string;
  label?: string;
  title?: string;
  sig?: string;
  box?: [number, number, number, number];
  draws?: string[];
  glyph?: string;
  kids?: Spec[];
  decided?: string;
};

function tree(root: Spec, areas: Area[] = []): ElementTree {
  const nodes: TreeNode[] = [];
  const emit = (s: Spec, parent: number | null): void => {
    const id = nodes.length;
    const role = s.role ?? "group";
    const names: TreeNode["names"] = [];
    if (s.words) names.push({ from: "words", text: s.words });
    if (s.label) names.push({ from: "label", text: s.label });
    if (s.title) names.push({ from: "title", text: s.title });
    const [x, y, w, h] = s.box ?? [0, 0, 10, 10];
    nodes.push({
      id,
      parent,
      role,
      el: `${role}#${id}`,
      names,
      draws: s.draws ?? (role === "group" ? [] : [role]),
      ...(s.glyph ? { glyph: s.glyph } : {}),
      sig: s.sig ?? `${role}#${id}`,
      box: { x, y, w, h },
      ...(s.decided ? { decided: { selector: s.decided, root: true } } : {}),
    });
    for (const k of s.kids ?? []) emit(k, id);
  };
  emit(root, null);
  return { view: { w: 1000, h: 800 }, areas, nodes };
}

const find = (t: ElementTree, el: string): number => {
  const n = t.nodes.find(
    (x) => x.names.some((nm) => nm.text === el) || x.el === el,
  );
  if (!n) throw new Error(`no node ${el}`);
  return n.id;
};
const how = (r: MatchResult, m: number): string | undefined =>
  r.pairs.find((p) => p.mock === m)?.how;
const partner = (r: MatchResult, m: number): number | undefined =>
  r.pairs.find((p) => p.mock === m)?.app;

describe("nameKey", () => {
  test("symbols, case and accents fold away", () => {
    expect(nameKey("≡ Queue")).toBe("queue");
    expect(nameKey("▶ Play all")).toBe("play all");
    expect(nameKey("Électro")).toBe("electro");
  });
  test("nothing to match on: a symbol, a number", () => {
    expect(nameKey("▶")).toBeNull();
    expect(nameKey("12")).toBeNull();
  });
});

describe("matchTrees", () => {
  test("a pill and an icon button pair by name; the Play disc pairs by order between Previous and Next", () => {
    const mock = tree({
      kids: [
        { role: "button", words: "⏮", title: "Previous" },
        { role: "button", words: "▶", draws: ["box", "icon"], glyph: "▶" },
        { role: "button", words: "⏭", title: "Next" },
        { role: "button", words: "≡ Queue" },
      ],
    });
    const app = tree({
      kids: [
        {
          role: "button",
          label: "Previous",
          kids: [{ role: "icon", glyph: "skip-previous" }],
        },
        {
          role: "button",
          label: "Play",
          kids: [{ role: "icon", glyph: "play-arrow" }],
        },
        {
          role: "button",
          label: "Next",
          kids: [{ role: "icon", glyph: "skip-next" }],
        },
        {
          role: "button",
          label: "Queue",
          kids: [{ role: "icon", glyph: "queue-music" }],
        },
      ],
    });
    const r = matchTrees({ mock, app });
    const play = mock.nodes.find((n) => n.glyph === "▶")!.id;
    expect(how(r, play)).toBe("order");
    expect(app.nodes[partner(r, play)!]!.names[0]!.text).toBe("Play");
    const queue = find(mock, "≡ Queue");
    expect(how(r, queue)).toBe("name");
    expect(app.nodes[partner(r, queue)!]!.names[0]!.text).toBe("Queue");
    // The app's glyph inside a paired button the mock draws a glyph in itself: absorbed, not extra.
    expect(
      r.extra.filter((l) => app.nodes[l.id]!.glyph === "play-arrow"),
    ).toEqual([]);
  });

  test("a pair by position alone needs the same role", () => {
    const mock = tree({
      kids: [
        { role: "text", words: "A" },
        { role: "select", words: "Group: Genre" },
        { role: "text", words: "B" },
      ],
    });
    const app = tree({
      kids: [
        { role: "text", words: "A" },
        { role: "button", label: "Filter" },
        { role: "text", words: "B" },
      ],
    });
    const r = matchTrees({ mock, app });
    expect(partner(r, find(mock, "Group: Genre"))).toBeUndefined();
    expect(r.missing.map((l) => l.id)).toEqual([find(mock, "Group: Genre")]);
    expect(r.extra.map((l) => l.id)).toEqual([find(app, "Filter")]);
  });

  test("repeated rows pair as groups, one representative compared, the rest neither missing nor extra", () => {
    const row = (t: string, y: number, sig: string): Spec => ({
      role: "box",
      sig,
      box: [0, y, 800, 40],
      kids: [{ role: "text", words: t }],
    });
    const mock = tree({
      kids: [
        { role: "heading", words: "All songs" },
        ...["a", "b", "c", "d"].map((t, i) =>
          row(`mock ${t}`, 50 + 40 * i, "div.tr"),
        ),
      ],
    });
    const app = tree({
      kids: [
        { role: "heading", words: "All songs" },
        ...["x", "y", "z"].map((t, i) =>
          row(`app ${t}`, 50 + 38 * i, "div.row"),
        ),
      ],
    });
    const r = matchTrees({ mock, app });
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]!.mock).toHaveLength(4);
    expect(r.groups[0]!.app).toHaveLength(3);
    expect(how(r, find(mock, "mock a"))).toBe("order");
    expect(r.missing).toEqual([]);
    expect(r.extra).toEqual([]);
  });

  test("words repeated unequally do not pair across rows", () => {
    const mock = tree({
      kids: [
        { role: "text", words: "Electro" },
        { role: "text", words: "Electro" },
      ],
    });
    const app = tree({ kids: [{ role: "button", words: "Electro" }] });
    const r = matchTrees({ mock, app });
    expect(r.pairs.filter((p) => p.how === "text" || p.how === "name")).toEqual(
      [],
    );
  });

  test("regions pair by area; words pair only in the same area", () => {
    const areas = (side: "m" | "a"): Area[] => [
      {
        name: "sidebar",
        element: "aside",
        floating: false,
        x: 0,
        y: 0,
        width: 200,
        height: 700,
        reach: 700,
      },
      {
        name: "main",
        element: "main",
        floating: false,
        x: 200,
        y: 0,
        width: 800,
        height: 700,
        reach: 700,
      },
      {
        name: "bottom bar",
        element: side,
        floating: false,
        x: 0,
        y: 700,
        width: 1000,
        height: 100,
        reach: 100,
      },
    ];
    const mock = tree(
      {
        box: [0, 0, 1000, 800],
        kids: [
          {
            role: "box",
            box: [0, 0, 200, 700],
            kids: [{ role: "button", words: "Queue", box: [10, 10, 100, 20] }],
          },
          {
            role: "group",
            box: [200, 0, 800, 700],
            kids: [
              { role: "text", words: "x", box: [210, 10, 10, 10] },
              { role: "text", words: "y", box: [210, 30, 10, 10] },
            ],
          },
          {
            role: "box",
            box: [0, 700, 1000, 100],
            kids: [
              { role: "button", words: "Autoplay", box: [800, 720, 80, 20] },
              { role: "button", words: "z", box: [900, 720, 80, 20] },
            ],
          },
        ],
      },
      areas("m"),
    );
    const app = tree(
      {
        box: [0, 0, 1000, 800],
        kids: [
          {
            role: "box",
            box: [0, 0, 200, 700],
            kids: [
              { role: "text", words: "nothing", box: [10, 10, 10, 10] },
              { role: "text", words: "else", box: [10, 30, 10, 10] },
            ],
          },
          {
            role: "group",
            box: [200, 0, 800, 700],
            kids: [
              { role: "button", words: "Queue", box: [210, 10, 100, 20] },
              { role: "text", words: "y", box: [210, 30, 10, 10] },
            ],
          },
          {
            role: "box",
            box: [0, 700, 1000, 100],
            kids: [
              { role: "button", label: "Autoplay", box: [800, 720, 30, 20] },
              { role: "button", label: "q", box: [900, 720, 30, 20] },
            ],
          },
        ],
      },
      areas("a"),
    );
    const r = matchTrees({ mock, app });
    expect(r.pairs.filter((p) => p.how === "region")).toHaveLength(3);
    expect(partner(r, find(mock, "Queue"))).toBeUndefined();
    expect(how(r, find(mock, "Autoplay"))).toBe("name");
  });

  test("a container pairs by its contents", () => {
    const mock = tree({
      kids: [
        {
          role: "box",
          kids: [
            { role: "heading", words: "Your library" },
            { role: "button", words: "Play all" },
          ],
        },
        { role: "text", words: "other" },
      ],
    });
    const app = tree({
      kids: [
        {
          role: "group",
          kids: [
            { role: "heading", words: "Your library" },
            { role: "button", words: "Play all" },
          ],
        },
        { role: "text", words: "other" },
      ],
    });
    const r = matchTrees({ mock, app });
    expect(how(r, 1)).toBe("contents");
    expect(partner(r, 1)).toBe(1);
  });

  test("pins win, and a split keeps a pair apart", () => {
    const mock = tree({
      kids: [
        { role: "button", words: "Save" },
        { role: "button", words: "Share" },
      ],
    });
    const app = tree({
      kids: [
        { role: "button", words: "Save" },
        { role: "button", words: "Share" },
      ],
    });
    const r = matchTrees({
      mock,
      app,
      corrections: [
        { mock: 1, app: 2, split: false },
        { mock: 2, app: null, split: true },
      ],
    });
    expect(how(r, 1)).toBe("pin");
    expect(partner(r, 1)).toBe(2);
    expect(partner(r, 2)).toBeUndefined();
    expect(r.missing.map((l) => l.id)).toEqual([2]);
    expect(r.extra.map((l) => l.id)).toEqual([1]);
  });

  test("a leftover's unpaired insides fold into it, and a decision on it is carried", () => {
    const mock = tree({
      kids: [
        {
          role: "box",
          decided: ".hero",
          kids: [
            { role: "text", words: "t1" },
            { role: "text", words: "t2" },
          ],
        },
      ],
    });
    const app = tree({ kids: [] });
    const r = matchTrees({ mock, app });
    expect(r.missing).toHaveLength(1);
    expect(r.missing[0]!.holds).toBe(2);
    expect(r.missing[0]!.decided).toBe(".hero");
  });
  test("words inside a pair are read with it only when the other side says them, and never take unpaired insides along", () => {
    const mock = tree({
      kids: [
        {
          role: "button",
          words: "Song title",
          draws: ["box"],
          kids: [
            { role: "text", words: "Song title" },
            {
              role: "text",
              words: "3:42 extra",
              kids: [
                { role: "button", label: "Like" },
                { role: "button", label: "Hide" },
              ],
            },
          ],
        },
      ],
    });
    const app = tree({
      kids: [{ role: "button", words: "Song title", draws: ["box", "text"] }],
    });
    const r = matchTrees({ mock, app });
    // "Song title" is said by the paired app button: read with it.
    expect(r.absorbed.map((a) => a.id)).toContain(find(mock, "Song title") + 1);
    // "3:42 extra" is not, and it holds two buttons: reported, holding them.
    const extraWords = find(mock, "3:42 extra");
    expect(r.missing.map((l) => l.id)).toEqual([extraWords]);
    expect(r.missing[0]!.holds).toBe(2);
  });

  test("repeated groups of two unlike roles do not pair by shape and place alone", () => {
    const at = (i: number): [number, number, number, number] => [
      10 + 60 * i,
      10,
      50,
      20,
    ];
    const mock = tree({
      kids: [0, 1, 2, 3].map((i) => ({
        role: "button" as const,
        sig: "button.chip",
        box: at(i),
      })),
    });
    const app = tree({
      kids: [0, 1, 2, 3].map((i) => ({
        role: "image" as const,
        sig: "img.cover",
        box: at(i),
      })),
    });
    const r = matchTrees({ mock, app });
    expect(r.groups).toEqual([]);
    expect(r.missing).toHaveLength(1);
    expect(r.extra).toHaveLength(1);
  });

  test("a split keeps a repeated member out of its group, to be reported", () => {
    const at = (i: number): [number, number, number, number] => [
      10,
      10 + 30 * i,
      100,
      20,
    ];
    const mock = tree({
      kids: [0, 1, 2].map((i) => ({
        role: "button" as const,
        sig: "button.row",
        box: at(i),
      })),
    });
    const app = tree({
      kids: [0, 1, 2].map((i) => ({
        role: "button" as const,
        sig: "button.r",
        box: at(i),
      })),
    });
    const r = matchTrees({
      mock,
      app,
      corrections: [{ mock: 3, app: null, split: true }],
    });
    expect(r.groups).toHaveLength(1);
    expect(r.missing.map((l) => l.id)).toEqual([3]);
  });

  test("a pin a split forbids is a conflict, not a pair", () => {
    const mock = tree({ kids: [{ role: "button", words: "Save" }] });
    const app = tree({ kids: [{ role: "button", words: "Keep" }] });
    const r = matchTrees({
      mock,
      app,
      corrections: [
        { mock: 1, app: 1, split: true },
        { mock: 1, app: 1, split: false },
      ],
    });
    expect(partner(r, 1)).toBeUndefined();
    expect(r.conflicts).toHaveLength(1);
  });
});
