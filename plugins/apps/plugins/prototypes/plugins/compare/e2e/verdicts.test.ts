import { describe, expect, test } from "bun:test";
import { matchTrees } from "./matcher";
import { pairDifferences } from "./pair-differences";
import type { ElementTree, NodeLook, NodeRole, TreeNode } from "./tree";
import { DEFAULT_TOLERANCE, type RawColor } from "./values";
import {
  areaLine,
  judgePairs,
  rollUp,
  type Difference,
  type PairVerdict,
} from "./verdicts";

// A tiny tree builder, as matcher.test.ts's, with a look per node.
type Spec = {
  role?: NodeRole;
  words?: string;
  label?: string;
  title?: string;
  sig?: string;
  box?: [number, number, number, number];
  draws?: string[];
  glyph?: string;
  look?: Partial<NodeLook>;
  kids?: Spec[];
};

/** A difference as these tests read it: the aspect and what is said (how much it shows and what sets it are tested apart). */
const plain = (
  ds: readonly Difference[],
): Pick<Difference, "aspect" | "what">[] =>
  ds.map(({ aspect, what }) => ({ aspect, what }));

const rgb = (r: number, g: number, b: number): RawColor => ({
  css: `rgb(${r}, ${g}, ${b})`,
  rgba: [r, g, b, 1],
});

const PLAIN: NodeLook = {
  radius: 0,
  fill: null,
  ownFill: null,
  fillImage: false,
  border: null,
  shadow: false,
  padding: [0, 0, 0, 0],
  gap: null,
  flowKids: 0,
  ink: null,
  type: null,
};

function tree(root: Spec): ElementTree {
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
      look: { ...PLAIN, ...s.look },
    });
    for (const k of s.kids ?? []) emit(k, id);
  };
  emit(root, null);
  return { view: { w: 1000, h: 800 }, areas: [], nodes };
}

const node = (t: ElementTree, text: string): number => {
  const n = t.nodes.find(
    (x) => x.names.some((nm) => nm.text === text) || x.el === text,
  );
  if (!n) throw new Error(`no node ${text}`);
  return n.id;
};

function judge(mock: ElementTree, app: ElementTree) {
  const result = matchTrees({ mock, app });
  const verdicts = judgePairs({ result, mock, app, tol: DEFAULT_TOLERANCE });
  return { result, verdicts };
}

const of = (vs: PairVerdict[], mockId: number): PairVerdict => {
  const v = vs.find((x) => x.mock === mockId);
  if (!v) throw new Error(`node ${mockId} is not paired`);
  return v;
};
const aspects = (v: PairVerdict): string[] => [
  ...new Set(v.differences.map((d) => d.aspect)),
];

const ACCENT = rgb(120, 90, 250);
const MUTED = rgb(60, 60, 66);

describe("judgePairs", () => {
  test("the mock's Play disc against the app's bare icon button: shape and icon differ, how it was paired kept", () => {
    const mock = tree({
      box: [0, 0, 400, 60],
      kids: [
        {
          role: "button",
          title: "Previous",
          glyph: "⏮",
          box: [100, 20, 20, 20],
          draws: ["icon"],
        },
        {
          role: "button",
          glyph: "▶",
          draws: ["box", "icon"],
          box: [140, 10, 40, 40],
          look: { fill: ACCENT, radius: 20, ink: rgb(255, 255, 255) },
        },
        {
          role: "button",
          title: "Next",
          glyph: "⏭",
          box: [200, 20, 20, 20],
          draws: ["icon"],
        },
      ],
    });
    const app = tree({
      box: [0, 0, 400, 60],
      kids: [
        {
          role: "button",
          label: "Previous",
          box: [100, 20, 20, 20],
          kids: [
            { role: "icon", glyph: "skip-previous", box: [102, 22, 16, 16] },
          ],
        },
        {
          role: "button",
          label: "Play",
          box: [140, 10, 40, 40],
          kids: [
            {
              role: "icon",
              glyph: "play_arrow",
              box: [150, 20, 20, 20],
              look: { ink: rgb(255, 255, 255) },
            },
          ],
        },
        {
          role: "button",
          label: "Next",
          box: [200, 20, 20, 20],
          kids: [{ role: "icon", glyph: "skip-next", box: [202, 22, 16, 16] }],
        },
      ],
    });
    const { verdicts } = judge(mock, app);
    const play = of(verdicts, 2);
    expect(play.how).toBe("order");
    expect(aspects(play)).toEqual(["shape", "icon"]);
    expect(play.differences.find((d) => d.aspect === "shape")?.what).toContain(
      "a box (fill #785afa, radius 20) → no box",
    );
    // The app's svg is read with its button: ▶ against play_arrow.
    expect(play.differences.find((d) => d.aspect === "icon")?.what).toBe(
      "▶ → play_arrow",
    );
  });

  test("a pill saying Queue against an icon button named Queue: the label is missing, named only by its aria-label", () => {
    const mock = tree({
      kids: [
        {
          role: "button",
          words: "≡ Queue",
          glyph: "≡",
          draws: ["box", "text", "icon"],
        },
      ],
    });
    const app = tree({
      kids: [
        {
          role: "button",
          label: "Queue",
          kids: [{ role: "icon", glyph: "queue-music" }],
        },
      ],
    });
    const { verdicts } = judge(mock, app);
    const v = of(verdicts, 1);
    expect(v.how).toBe("name");
    const label = v.differences.find((d) => d.aspect === "label");
    expect(label?.what).toBe(
      '"≡ Queue" → no words (named only by its label "Queue")',
    );
  });

  test("the same look reads same; colour, type and padding differences are named with their values", () => {
    const look: Partial<NodeLook> = {
      fill: MUTED,
      radius: 6,
      padding: [4, 8, 4, 8],
      ink: rgb(230, 230, 230),
      type: {
        size: 13,
        weight: 500,
        lineHeight: 18,
        family: "Inter",
        tracking: 0,
        case: "none",
      },
    };
    const mock = tree({
      kids: [
        { role: "button", words: "Shuffle", look },
        { role: "button", words: "Sort", look },
      ],
    });
    const app = tree({
      kids: [
        { role: "button", words: "Shuffle", look },
        {
          role: "button",
          words: "Sort",
          look: {
            ...look,
            fill: ACCENT,
            padding: [6, 8, 6, 8],
            type: {
              size: 14,
              weight: 500,
              lineHeight: 18,
              family: "Inter Variable",
              tracking: 0,
              case: "none",
            },
          },
        },
      ],
    });
    const { verdicts } = judge(mock, app);
    expect(of(verdicts, node(mock, "Shuffle")).differences).toEqual([]);
    const sort = of(verdicts, node(mock, "Sort"));
    expect(aspects(sort)).toEqual(["colour", "spacing", "type"]);
    expect(sort.differences.map((d) => d.what)).toEqual([
      expect.stringMatching(/^fill #3c3c42 → #785afa \(ΔE /),
      "padding top 4 → 6, bottom 4 → 6",
      // Inter Variable is Inter: only the size differs.
      "size 13 → 14",
    ]);
  });

  test("spacing is read from the paired element before it: a shifted container moves nothing inside", () => {
    const mock = tree({
      box: [0, 0, 500, 100],
      kids: [
        {
          role: "box",
          box: [0, 0, 500, 100],
          words: "Card",
          kids: [
            { role: "button", words: "One", box: [10, 10, 40, 20] },
            { role: "button", words: "Two", box: [58, 10, 40, 20] },
          ],
        },
      ],
    });
    // The app's card sits 30px lower; its buttons keep their insets, but the gap between them is 12, not 8.
    const app = tree({
      box: [0, 0, 500, 130],
      kids: [
        {
          role: "box",
          box: [0, 30, 500, 100],
          words: "Card",
          kids: [
            { role: "button", words: "One", box: [10, 40, 40, 20] },
            { role: "button", words: "Two", box: [62, 40, 40, 20] },
          ],
        },
      ],
    });
    const { verdicts } = judge(mock, app);
    expect(of(verdicts, node(mock, "One")).differences).toEqual([]);
    expect(plain(of(verdicts, node(mock, "Two")).differences)).toEqual([
      { aspect: "spacing", what: "across 8 → 12 after One" },
    ]);
  });

  test("a repeated group's representative compares looks, never its sample words", () => {
    const row = (w: string, y: number): Spec => ({
      role: "box",
      sig: "row",
      words: w,
      box: [0, y, 300, 30],
    });
    const mock = tree({
      box: [0, 0, 300, 200],
      kids: [row("Song A", 0), row("Song B", 30), row("Song C", 60)],
    });
    const app = tree({
      box: [0, 0, 300, 200],
      kids: [
        row("Track X", 0),
        row("Track Y", 30),
        row("Track Z", 60),
        row("Track W", 90),
      ],
    });
    const { verdicts } = judge(mock, app);
    const rep = verdicts.find((v) => v.how === "group")!;
    expect(rep.group).toEqual({ mock: 3, app: 4, stands: [1, 2, 3, 4] });
    expect(rep.differences).toEqual([]);
  });

  test("a tree read without looks is judged on what it carries, and says so", () => {
    const mock = tree({ kids: [{ role: "button", words: "Play" }] });
    const app = tree({ kids: [{ role: "button", words: "Play" }] });
    delete mock.nodes[1]!.look;
    const { verdicts } = judge(mock, app);
    expect(of(verdicts, 1).unread).toBe(true);
  });
});

describe("rollUp", () => {
  test("an area's line names each differing part with how it was paired, then what is missing and extra", () => {
    const mock = tree({
      box: [0, 0, 400, 60],
      kids: [
        {
          role: "button",
          title: "Previous",
          glyph: "⏮",
          box: [100, 20, 20, 20],
          draws: ["icon"],
        },
        {
          role: "button",
          glyph: "▶",
          draws: ["box", "icon"],
          box: [140, 10, 40, 40],
          look: { fill: ACCENT, radius: 20 },
        },
        {
          role: "button",
          title: "Next",
          glyph: "⏭",
          box: [200, 20, 20, 20],
          draws: ["icon"],
        },
        { role: "button", words: "Autoplay", box: [300, 20, 60, 20] },
      ],
    });
    const app = tree({
      box: [0, 0, 400, 60],
      kids: [
        {
          role: "button",
          label: "Previous",
          glyph: "⏮",
          box: [100, 20, 20, 20],
          draws: ["icon"],
        },
        {
          role: "button",
          label: "Play",
          glyph: "▶",
          draws: ["icon"],
          box: [140, 10, 40, 40],
        },
        {
          role: "button",
          label: "Next",
          glyph: "⏭",
          box: [200, 20, 20, 20],
          draws: ["icon"],
        },
        {
          role: "button",
          label: "Autoplay",
          glyph: "all-inclusive",
          box: [300, 20, 60, 20],
          draws: ["icon"],
        },
        { role: "text", words: "after this song", box: [360, 20, 30, 20] },
      ],
    });
    const result = matchTrees({ mock, app });
    const verdicts = judgePairs({ result, mock, app, tol: DEFAULT_TOLERANCE });
    const [page] = rollUp({ verdicts, result, mock, app });
    expect(areaLine(page!)).toBe(
      "page: different (Play [order]: shape; Autoplay [name]: icon, label) — 4 pair(s), 2 same · 1 extra",
    );
  });
});

describe("matchTrees, looks deciding a pair", () => {
  test("a bar the mock draws as its fill alone pairs with the app's fill, not the track around it: the track is extra", () => {
    const bar = (fills: Spec[]): Spec => ({
      role: "button",
      words: "Breakbot 28",
      box: [0, 0, 500, 20],
      kids: [
        { role: "text", words: "Breakbot", box: [0, 0, 100, 20] },
        ...fills,
        { role: "text", words: "28", box: [460, 0, 30, 20] },
      ],
    });
    const mock = tree({
      kids: [
        bar([{ role: "box", box: [110, 5, 310, 10], look: { fill: ACCENT } }]),
      ],
    });
    const app = tree({
      kids: [
        bar([
          {
            role: "box",
            label: "Breakbot",
            box: [110, 7, 300, 5],
            look: { fill: MUTED },
            kids: [
              { role: "box", box: [110, 7, 290, 5], look: { fill: ACCENT } },
            ],
          },
        ]),
      ],
    });
    const { result, verdicts } = judge(mock, app);
    const fill = mock.nodes.find((n) => n.role === "box")!.id;
    const appFill = app.nodes.filter((n) => n.role === "box").at(-1)!.id;
    expect(of(verdicts, fill).app).toBe(appFill);
    expect(result.extra.map((l) => app.nodes[l.id]!.names[0]?.text)).toEqual([
      "Breakbot",
    ]);
  });

  test("a nav list's rows are labels: an app row saying other words is extra, not the same part with other content", () => {
    const nav = (ws: string[]): Spec => ({
      role: "group",
      box: [0, 0, 200, 300],
      kids: ws.map((w, i) => ({
        role: "button",
        sig: "nav",
        words: w,
        box: [0, i * 30, 200, 30] as [number, number, number, number],
        kids: [
          {
            role: "icon",
            glyph: "x",
            box: [4, i * 30 + 7, 16, 16] as [number, number, number, number],
          },
          {
            role: "text",
            words: w,
            box: [24, i * 30, 150, 30] as [number, number, number, number],
          },
        ],
      })),
    });
    const mock = tree({ kids: [nav(["Listen", "All songs", "Explore"])] });
    const app = tree({
      kids: [nav(["Listen", "All songs", "Explore", "Most played"])],
    });
    const { result } = judge(mock, app);
    expect(result.extra.map((l) => app.nodes[l.id]!.names[0]?.text)).toEqual([
      "Most played",
    ]);
    // Its icon is not paired with anything by position.
    const icon = app.nodes.filter((n) => n.role === "icon").at(-1)!.id;
    expect(result.pairs.some((p) => p.app === icon)).toBe(false);
  });

  test("a list of songs is content: an app row the mock does not show is the same part", () => {
    const list = (ws: string[]): Spec => ({
      role: "group",
      box: [0, 0, 400, 300],
      kids: ws.map((w, i) => ({
        role: "box",
        sig: "song",
        words: w,
        box: [0, i * 30, 400, 30] as [number, number, number, number],
      })),
    });
    const mock = tree({ kids: [list(["Song A", "Song B", "Song C"])] });
    const app = tree({
      kids: [list(["Track X", "Track Y", "Track Z", "Track W"])],
    });
    const { result } = judge(mock, app);
    expect(result.extra).toEqual([]);
  });
});

describe("review guards", () => {
  test("an outlined box against an outlined box holding a filled one keeps its outer pair", () => {
    const card = (inner: Spec[]): Spec => ({
      role: "button",
      words: "Card",
      box: [0, 0, 300, 100],
      kids: [
        { role: "text", words: "Title", box: [10, 10, 100, 20] },
        ...inner,
        { role: "text", words: "Footer", box: [10, 80, 100, 20] },
      ],
    });
    const mock = tree({
      kids: [
        card([
          {
            role: "box",
            box: [10, 35, 280, 40],
            look: { border: { width: 1, color: MUTED } },
          },
        ]),
      ],
    });
    const app = tree({
      kids: [
        card([
          {
            role: "box",
            box: [10, 35, 280, 40],
            look: { border: { width: 1, color: MUTED } },
            kids: [
              { role: "box", box: [12, 37, 276, 36], look: { fill: ACCENT } },
            ],
          },
        ]),
      ],
    });
    const { result } = judge(mock, app);
    const outer = mock.nodes.find((n) => n.role === "box")!.id;
    const appOuter = app.nodes.find((n) => n.role === "box")!.id;
    expect(result.pairs.find((p) => p.mock === outer)?.app).toBe(appOuter);
  });

  test("a gap spaces nothing in a container holding one child", () => {
    const mock = tree({
      kids: [{ role: "button", words: "Go", look: { gap: 6, flowKids: 1 } }],
    });
    const app = tree({
      kids: [{ role: "button", words: "Go", look: { gap: 8, flowKids: 1 } }],
    });
    const { verdicts } = judge(mock, app);
    expect(of(verdicts, 1).differences).toEqual([]);
  });

  test("icon-only rows paired by name: an app row with a name of its own is extra", () => {
    const rail = (ns: string[]): Spec => ({
      role: "group",
      box: [0, 0, 40, 300],
      kids: ns.map((n, i) => ({
        role: "button",
        sig: "rail",
        label: n,
        box: [0, i * 40, 40, 40] as [number, number, number, number],
      })),
    });
    const mock = tree({ kids: [rail(["Home", "Search", "Library"])] });
    const app = tree({
      kids: [rail(["Home", "Search", "Library", "Settings"])],
    });
    const { result } = judge(mock, app);
    expect(result.extra.map((l) => app.nodes[l.id]!.names[0]?.text)).toEqual([
      "Settings",
    ]);
  });

  test("a padding that differs is said once, as the container's content inset, never on each element it moves", () => {
    // The mock's page pads its content by 28; the app's paired page draws it flush.
    const page = (pad: number): Spec => ({
      role: "box",
      words: "Page",
      box: [0, 0, 600, 300],
      kids: [
        { role: "heading", words: "Stations", box: [pad, 10, 100, 20] },
        { role: "heading", words: "Recent", box: [pad, 60, 100, 20] },
        { role: "heading", words: "Gems", box: [pad, 110, 100, 20] },
      ],
    });
    const mock = tree({ box: [0, 0, 600, 300], kids: [page(28)] });
    const app = tree({ box: [0, 0, 600, 300], kids: [page(0)] });
    const { verdicts } = judge(mock, app);
    expect(plain(of(verdicts, node(mock, "Page")).differences)).toEqual([
      { aspect: "spacing", what: "content inset left 28 → 0" },
    ]);
    for (const w of ["Stations", "Recent", "Gems"])
      expect(of(verdicts, node(mock, w)).differences).toEqual([]);
  });

  test("a gap holding something one side draws alone is that leftover's, not a spacing difference", () => {
    const mock = tree({
      box: [0, 0, 400, 200],
      kids: [
        { role: "heading", words: "Title", box: [0, 0, 100, 20] },
        { role: "button", words: "Go", box: [0, 30, 60, 20] },
      ],
    });
    // The app draws a subtitle between them: Go sits 40 lower.
    const app = tree({
      box: [0, 0, 400, 200],
      kids: [
        { role: "heading", words: "Title", box: [0, 0, 100, 20] },
        { role: "text", words: "A subtitle here", box: [0, 30, 200, 30] },
        { role: "button", words: "Go", box: [0, 70, 60, 20] },
      ],
    });
    const { verdicts, result } = judge(mock, app);
    expect(result.extra).toHaveLength(1);
    expect(of(verdicts, node(mock, "Go")).differences).toEqual([]);
  });

  test("swapped siblings are said as an order moved, never as gaps", () => {
    const row = (a: string, b: string): Spec => ({
      role: "group",
      box: [0, 0, 400, 20],
      kids: [
        { role: "button", words: a, box: [0, 0, 60, 20] },
        { role: "button", words: b, box: [100, 0, 60, 20] },
      ],
    });
    const mock = tree({ box: [0, 0, 400, 20], kids: [row("Alpha", "Beta")] });
    const app = tree({ box: [0, 0, 400, 20], kids: [row("Beta", "Alpha")] });
    const { verdicts } = judge(mock, app);
    // Two swapped: one of them moved, said once.
    const said = [node(mock, "Alpha"), node(mock, "Beta")].flatMap((id) =>
      plain(of(verdicts, id).differences),
    );
    expect(said).toEqual([
      { aspect: "spacing", what: expect.stringMatching(/^order moved in /) },
    ]);
  });

  test("after an element whose own size differs, a gap differs only when the pitch does too: a fixed cell and a flow row say nothing, a wider gap does", () => {
    const row = (w: number, gap: number, cell = 0): Spec => ({
      role: "group",
      box: [0, 0, 400, 20],
      kids: [
        { role: "button", words: "Wide", box: [0, 0, w, 20] },
        { role: "button", words: "Next", box: [(cell || w) + gap, 0, 60, 20] },
      ],
    });
    // A 150 cell: the mock's element fills it, the app's is 40 wide.
    let { verdicts } = judge(
      tree({ box: [0, 0, 400, 20], kids: [row(150, 10)] }),
      tree({ box: [0, 0, 400, 20], kids: [row(40, 10, 150)] }),
    );
    const mock = tree({ box: [0, 0, 400, 20], kids: [row(150, 10)] });
    expect(aspects(of(verdicts, node(mock, "Wide")))).toEqual(["size"]);
    expect(plain(of(verdicts, node(mock, "Next")).differences)).toEqual([]);
    // Wider and further apart: the gap grew too.
    ({ verdicts } = judge(
      tree({ box: [0, 0, 400, 20], kids: [row(100, 8)] }),
      tree({ box: [0, 0, 400, 20], kids: [row(120, 24)] }),
    ));
    expect(plain(of(verdicts, node(mock, "Next")).differences)).toEqual([
      { aspect: "spacing", what: "across 8 → 24 after Wide" },
    ]);
    // A flow row: wider, the same gap — only the width differs.
    ({ verdicts } = judge(
      tree({ box: [0, 0, 400, 20], kids: [row(100, 8)] }),
      tree({ box: [0, 0, 400, 20], kids: [row(120, 8)] }),
    ));
    expect(plain(of(verdicts, node(mock, "Next")).differences)).toEqual([]);
  });
});

describe("how much a difference shows", () => {
  const page = (x: number, w: number, look: Partial<NodeLook>): Spec => ({
    label: "Page",
    box: [x, 30, w, 270],
    look,
    kids: ["Stations", "Recent", "Gems"].map((words, i) => ({
      role: "heading",
      words,
      box: [28, 40 + i * 50, 100, 20],
    })),
  });
  const head: Spec = {
    role: "heading",
    words: "Jukebox",
    box: [0, 0, 600, 20],
  };
  const spacing = (look: Partial<NodeLook>) => {
    const mock = tree({
      box: [0, 0, 600, 300],
      kids: [head, page(0, 600, look)],
    });
    const app = tree({
      box: [0, 0, 600, 300],
      kids: [head, page(20, 580, look)],
    });
    const { verdicts } = judge(mock, app);
    return of(verdicts, node(mock, "Page")).differences.filter(
      (d) => d.aspect === "spacing",
    );
  };

  test("the same place reached by another wrapper shows nothing; a card whose edge moved does", () => {
    const bare = spacing({});
    expect(bare.length).toBeGreaterThan(1);
    expect(bare.every((d) => d.cancels === true && d.visible === 0)).toBe(true);
    const card = spacing({ fill: ACCENT });
    expect(card.length).toBeGreaterThan(1);
    expect(card.some((d) => d.cancels === true)).toBe(false);
    expect(card.every((d) => d.visible > 0)).toBe(true);
  });

  test("an element far from its place shows its old place and its new one, not the distance", () => {
    const at = (y: number): ElementTree =>
      tree({
        box: [0, 0, 600, 700],
        kids: [head, { role: "heading", words: "Films", box: [0, y, 100, 20] }],
      });
    const [mock, app] = [at(30), at(600)];
    const { verdicts } = judge(mock, app);
    const [d] = of(verdicts, node(mock, "Films")).differences;
    expect(d).toMatchObject({ aspect: "spacing", visible: 2 * 100 * 20 });
  });

  test("a repeated group shows its instances inside the view, each its own part", () => {
    const list = (h: number): ElementTree =>
      tree({
        box: [0, 0, 1000, 2000],
        kids: Array.from({ length: 20 }, (_, i) => ({
          role: "button" as const,
          words: `Row ${"abcdefghijklmnopqrst"[i]!}`,
          sig: "button.row",
          box: [0, i * 100, 1000, h] as [number, number, number, number],
          draws: ["box"],
          look: { fill: ACCENT },
        })),
      });
    const mock = list(80);
    const app = list(90);
    const { verdicts } = judge(mock, app);
    const sizes = pairDifferences({
      state: "start",
      verdicts,
      mock,
      app,
    }).filter((d) => d.aspect === "size");
    // 10 of 90px on the 8 rows an 800px view shows (of 20): 8 × 10 / 800.
    expect(sizes.reduce((n, d) => n + d.shows, 0)).toBeCloseTo(0.1, 5);
  });
});
