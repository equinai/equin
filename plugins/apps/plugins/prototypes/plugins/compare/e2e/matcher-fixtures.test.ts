// The matcher on element trees dumped from saved Jukebox trial builds
// (round 4 B: att-1797696002-b37du7, round 4 C: att-1797694620-bapcd3)
// against their mock, proto-1792801597-cohp0r, at 1440×900, dark — the
// Listen start, the All songs scene and the Explore scene. Each fixture is
// a compare-diff run's `<out>-<state>-match.json` cut down to the trees and
// the mapping's pins.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { matchTrees, type Correction, type MatchResult } from "./matcher";
import type { ElementTree, TreeNode } from "./tree";

const FIXTURES = join(import.meta.dir, "fixtures");
const read = <T>(name: string): T =>
  JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as T;

type State = "start" | "all" | "explore";
type Trial = "round-4b" | "round-4c";

function run(trial: Trial, state: State) {
  const mock = read<ElementTree>(`jukebox-mock-${state}.fixture.json`);
  const f = read<{ app: ElementTree; pins: Correction[] }>(
    `jukebox-${trial}-${state}.fixture.json`,
  );
  const result = matchTrees({ mock, app: f.app, corrections: f.pins });
  return { mock, app: f.app, result };
}

const named = (t: ElementTree, test: (n: TreeNode) => boolean): TreeNode[] =>
  t.nodes.filter(test);
const words = (n: TreeNode): string[] => n.names.map((x) => x.text);
const pairOf = (r: MatchResult, mockId: number) =>
  r.pairs.find((p) => p.mock === mockId);

function one(
  t: ElementTree,
  what: string,
  f: (n: TreeNode) => boolean,
): TreeNode {
  const ns = named(t, f);
  if (ns.length !== 1) throw new Error(`${what}: ${ns.length} nodes`);
  return ns[0]!;
}

describe.each(["round-4b", "round-4c"] as const)("%s, Listen", (trial) => {
  const { mock, app, result } = run(trial, "start");

  test("the mock's Play disc pairs with the app's Play button, by order between Previous and Next", () => {
    const disc = one(mock, "mock play", (n) => n.el === "button.play");
    const p = pairOf(result, disc.id);
    expect(p?.how).toBe("order");
    expect(words(app.nodes[p!.app]!)).toContain("Play");
    expect(app.nodes[p!.app]!.role).toBe("button");
    for (const label of ["Previous", "Next"]) {
      const b = one(mock, label, (n) => n.names.some((x) => x.text === label));
      expect(pairOf(result, b.id)?.how).toBe("name");
    }
  });

  test('the "≡ Queue" pill pairs with the button named Queue', () => {
    const pill = one(
      mock,
      "queue pill",
      (n) => n.role === "button" && words(n).includes("≡ Queue"),
    );
    const p = pairOf(result, pill.id);
    expect(p?.how).toBe("name");
    expect(words(app.nodes[p!.app]!)).toContain("Queue");
  });

  test("the sidebar, main and bottom bar pair as regions", () => {
    expect(
      result.pairs
        .filter((p) => p.how === "region")
        .map((p) => p.area)
        .sort(),
    ).toEqual(["bottom bar", "main", "sidebar"]);
  });

  test("the nav glyphs pair with the app's icons, by order inside each nav row", () => {
    const home = one(mock, "⌂", (n) => n.glyph === "⌂" && n.role === "icon");
    const p = pairOf(result, home.id);
    expect(p?.how).toBe("order");
    expect(app.nodes[p!.app]!.role).toBe("icon");
  });
});

describe("round 4 B, All songs", () => {
  const { mock, app, result } = run("round-4b", "all");

  test('the mock\'s "Playable" chip is missing, not paired with another chip', () => {
    const chip = one(mock, "Playable", (n) => words(n).includes("Playable"));
    expect(pairOf(result, chip.id)).toBeUndefined();
    expect(result.missing.map((l) => l.id)).toContain(chip.id);
  });

  test("the labelled selects are missing; the app's icon-only toolbar buttons are extra", () => {
    const picks = named(mock, (n) => n.el === "label.dv-pick");
    expect(picks.length).toBe(3);
    for (const p of picks) expect(pairOf(result, p.id)).toBeUndefined();
    expect(
      result.extra.some((l) =>
        words(app.nodes[l.id]!).some((w) => /filter/i.test(w)),
      ),
    ).toBe(true);
  });

  test("the song rows pair as repeated groups, one representative compared", () => {
    const g = result.groups.find(
      (x) => mock.nodes[x.rep.mock]!.el === "div.song",
    );
    expect(g).toBeDefined();
    expect(g!.mock.length).toBeGreaterThan(3);
    expect(g!.app.length).toBeGreaterThan(3);
  });
});

describe("round 4 B, Explore", () => {
  const { mock, result } = run("round-4b", "explore");

  test("the stat tiles pair as a group", () => {
    expect(
      result.groups.some((g) => mock.nodes[g.rep.mock]!.el === "div.stat"),
    ).toBe(true);
  });

  test("the sidebar's views are labels: the app's Most played views are extra, not the mock's rows with other content", () => {
    const { app } = run("round-4b", "explore");
    const extra = result.extra.map((l) => app.nodes[l.id]!.names[0]?.text);
    expect(extra).toContain("Most played 10");
  });

  test("the heat map's cells are one group though the app lays them out in rows", () => {
    const { app } = run("round-4b", "explore");
    const heat = result.groups.find(
      (g) => mock.nodes[g.rep.mock]!.el === "div.c",
    );
    expect(heat).toBeDefined();
    // Every row's cells joined the paired group; none is left extra.
    expect(heat!.app.length).toBeGreaterThan(15 * 10);
    expect(
      result.extra
        .filter(
          (l) =>
            l.ids.length > 1 &&
            app.nodes[l.id]!.sig === app.nodes[heat!.rep.app]!.sig,
        )
        .map((l) => app.nodes[l.id]!.names[0]?.text),
    ).toEqual([]);
  });
});

describe.each([
  ["round-4b", "start"],
  ["round-4b", "all"],
  ["round-4b", "explore"],
  ["round-4c", "start"],
  ["round-4c", "all"],
  ["round-4c", "explore"],
] as const)("%s %s: every visible area is accounted for", (trial, state) => {
  const { mock, app, result } = run(trial, state);

  test("each node is paired, compared through its group's representative, reported, or read with its pair", () => {
    for (const [tree, side] of [
      [mock, "mock"],
      [app, "app"],
    ] as const) {
      const paired = new Set(
        result.pairs.map((p) => (side === "mock" ? p.mock : p.app)),
      );
      paired.add(0);
      const reported = new Set(
        (side === "mock" ? result.missing : result.extra).flatMap((l) => l.ids),
      );
      const absorbed = new Set(
        result.absorbed.filter((a) => a.side === side).map((a) => a.id),
      );
      const inGroup = new Set<number>();
      for (const g of result.groups)
        for (const m of side === "mock" ? g.mock : g.app)
          if (m !== (side === "mock" ? g.rep.mock : g.rep.app)) inGroup.add(m);
      const kids = new Map<number, number[]>();
      for (const n of tree.nodes)
        if (n.parent !== null)
          kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id]);
      const unaccounted: string[] = [];
      const walk = (id: number, held: boolean, grouped: boolean): void => {
        const n = tree.nodes[id]!;
        const inMember = grouped || inGroup.has(id);
        const here =
          held ||
          inMember ||
          paired.has(id) ||
          reported.has(id) ||
          absorbed.has(id);
        if (!here && n.role !== "group" && !n.sample) unaccounted.push(n.el);
        // A reported node holds its unpaired insides; a group member (not its
        // representative) its whole subtree, paired insides included.
        const holds = (held && !paired.has(id)) || reported.has(id);
        for (const k of kids.get(id) ?? [])
          walk(k, holds && !paired.has(k), inMember);
      };
      walk(0, false, false);
      expect(unaccounted).toEqual([]);
    }
  });

  test("no pin conflicts", () => {
    expect(result.conflicts).toEqual([]);
  });
});
