import { describe, expect, test } from "bun:test";
import type { ResolvedExemption } from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import { asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import {
  addedExemptions,
  followMoves,
  heldExemptions,
  pathBeforeMoves,
} from "./debt";
import { heldInManifest, manifestsAbove } from "./debt-only-shrinks";

const RULE = "surface-parts/no-spacing-in-feature";

function debt(plugin: string, path = "."): ResolvedExemption {
  return {
    kind: "debt",
    task: "task-1",
    rule: RULE,
    plugin,
    manifest: `plugins/${plugin}/exempt/index.ts`,
    path,
    target: path === "." ? `plugins/${plugin}` : `plugins/${plugin}/${path}`,
    reason: "r",
  };
}

describe("the spacing rules' ratchet", () => {
  test("holds debt and sanctioned entries of its rules, not local parts", () => {
    const other: ResolvedExemption = { ...debt("a"), rule: "x/y" };
    const { task: _task, ...held } = debt("c") as ResolvedExemption & {
      task: string;
    };
    const sanctioned: ResolvedExemption = { ...held, kind: "sanctioned" };
    const part: ResolvedExemption = {
      ...held,
      kind: "local-part",
      part: "Block",
      tried: [{ part: "primitives/css/grid", lacks: "l" }],
      path: "web/block.tsx",
      target: `${held.target}/web/block.tsx`,
    };
    expect(
      heldExemptions([debt("a"), other, sanctioned, part], new Set([RULE])),
    ).toEqual([debt("a"), sanctioned]);
  });

  test("an entry the base has is not added; a new plugin is", () => {
    const base = [debt("a"), debt("b")];
    expect(addedExemptions([debt("a")], base)).toEqual([]);
    expect(addedExemptions([debt("a"), debt("c")], base)).toEqual([debt("c")]);
  });

  test("an entry may be narrowed or moved into a child, never widened", () => {
    const base = [debt("a")];
    // Narrowed in place, and moved into a child plugin's own manifest.
    expect(addedExemptions([debt("a", "web/old")], base)).toEqual([]);
    expect(addedExemptions([debt("a/plugins/child")], base)).toEqual([]);
    // Widened: a child's entry replaced by its parent's.
    expect(addedExemptions([debt("a")], [debt("a/plugins/child")])).toEqual([
      debt("a"),
    ]);
    // Another rule's entry on the same directory covers nothing.
    expect(
      addedExemptions([debt("a")], [{ ...debt("a"), rule: "x/y" }]),
    ).toEqual([debt("a")]);
  });
});

describe("the base side across schema changes", () => {
  test("a base manifest written before `tried` was required is read, not refused", () => {
    // image-studio's manifest as a fork's merge base held it before
    // 9593bf7bc5 (GitHub #5): local parts with no `tried`, beside a debt entry.
    const atBase = [
      {
        rule: "surface-parts:no-spacing-in-feature-css",
        paths: ["web/prompt-bar.css"],
        kind: "local-part",
        part: "PromptDock",
        reason: "r",
      },
      { rule: RULE, paths: ["."], kind: "debt", task: "task-1", reason: "r" },
    ];
    const held = heldInManifest("apps/plugins/image-studio", atBase);
    expect(held.map((e) => [e.rule, e.kind, e.target])).toEqual([
      [RULE, "debt", "plugins/apps/plugins/image-studio"],
    ]);
    // Today's entry is covered by it.
    expect(
      addedExemptions([debt("apps/plugins/image-studio", "web")], held),
    ).toEqual([]);
  });
});

describe("manifestsAbove", () => {
  test("names the manifest of every plugin a path is in or under", () => {
    const child = debt("a/plugins/b", "web/x.tsx");
    expect(manifestsAbove(child.target)).toEqual([
      debt("a").manifest,
      child.manifest,
    ]);
    expect(manifestsAbove(debt("a").target)).toEqual([debt("a").manifest]);
  });
});

describe("the ratchet across plugin moves", () => {
  // A fake top-level plugin `old` moved to `new`.
  const MOVE = { from: asPluginId("old"), to: asPluginId("new") };
  const before = debt("old", "web/x.tsx");
  const after = debt("new", "web/x.tsx");

  test("an entry carried by a move is not added", () => {
    expect(addedExemptions([after], [before])).toEqual([after]);
    expect(addedExemptions([after], followMoves([before], [MOVE]))).toEqual([]);
  });

  test("a move does not widen: a new entry in the moved plugin is still added", () => {
    const other = debt("new", "web/y.tsx");
    expect(addedExemptions([other], followMoves([before], [MOVE]))).toEqual([
      other,
    ]);
  });

  test("a path of today maps back to where it was at the base", () => {
    expect(pathBeforeMoves(after.target, [MOVE])).toBe(before.target);
    const elsewhere = debt("a", "web/z.tsx").target;
    expect(pathBeforeMoves(elsewhere, [MOVE])).toBe(elsewhere);
  });

  test("a sibling sharing the old name's prefix is not moved", () => {
    const sibling = debt("older", "web/a.tsx");
    expect(followMoves([sibling], [MOVE])).toEqual([sibling]);
  });
});
