import { describe, expect, test } from "bun:test";
import {
  agentWritePlaces,
  decodeWritePlaces,
  encodeWritePlaces,
} from "./write-places";

const base = {
  scratchDir: "/tmp/equin-scratch/conv-1",
  dataRoot: "/h/u/.equin",
  outputDir: "/h/u/equin-agents",
  home: "/h/u",
  userTempDir: null,
  workspaceToolPlaces: [],
  grantedFolders: [],
};

describe("agentWritePlaces", () => {
  test("a worktree launch: its workspace, scratch, /tmp, the data root, the output folder, the repository's git dir, the tool caches", () => {
    const places = agentWritePlaces({
      ...base,
      workspaceRoot: "/h/u/repo/.claude/worktrees/att-1",
      repoGitDir: "/h/u/repo/.git",
    });
    const of = (use: string) =>
      places.filter((p) => p.use === use).map((p) => p.path);
    expect(of("files")).toEqual([
      "/h/u/repo/.claude/worktrees/att-1",
      "/tmp/equin-scratch/conv-1",
      "/tmp",
      "/h/u/equin-agents",
    ]);
    expect(of("tools")).toEqual([
      "/h/u/.equin",
      "/h/u/repo/.git",
      "/h/u/.cache",
      "/h/u/.bun",
      "/h/u/.npm",
      "/h/u/.cargo",
      "/h/u/.rustup",
      "/h/u/.local",
      "/h/u/go",
      "/h/u/Library/Caches",
    ]);
  });

  test("nothing of Claude Code's own folder: its user settings widen every agent's sandbox", () => {
    const places = agentWritePlaces({
      ...base,
      workspaceRoot: "/h/u/repo/.claude/worktrees/att-1",
      repoGitDir: "/h/u/repo/.git",
    });
    for (const p of places) {
      expect(p.path).not.toBe("/h/u/.claude.json");
      expect(
        "/h/u/.claude/settings.json".startsWith(`${p.path}/`) ||
          p.path === "/h/u/.claude",
      ).toBe(false);
    }
  });

  test("the account's temp folder is the agent's own; a repository's declared folders are tool state", () => {
    const places = agentWritePlaces({
      ...base,
      workspaceRoot: "/h/u/.equin/state/repo-workspaces/att-1",
      repoGitDir: "/h/u/dev/game/.git",
      userTempDir: "/private/var/folders/aa/bb/T",
      workspaceToolPlaces: ["/h/u/Library/Application Support/Godot"],
    });
    expect(places).toContainEqual({
      path: "/private/var/folders/aa/bb/T",
      use: "files",
    });
    expect(places.at(-1)).toEqual({
      path: "/h/u/Library/Application Support/Godot",
      use: "tools",
    });
  });

  test("a folder the user granted is the agent's own, for commands and edits", () => {
    expect(
      agentWritePlaces({
        ...base,
        workspaceRoot: "/h/u/dev/game",
        repoGitDir: null,
        grantedFolders: ["/h/u/Downloads"],
      }),
    ).toContainEqual({ path: "/h/u/Downloads", use: "files" });
  });

  test("a declared folder that is not absolute refuses the launch", () => {
    expect(() =>
      agentWritePlaces({
        ...base,
        workspaceRoot: "/h/u/dev/game",
        repoGitDir: null,
        workspaceToolPlaces: ["~/Library/Application Support/Godot"],
      }),
    ).toThrow(/not an absolute path/);
  });

  test("a project launch in its own folder: no git dir outside the workspace", () => {
    const places = agentWritePlaces({
      ...base,
      workspaceRoot: "/h/u/dev/game",
      repoGitDir: null,
    });
    expect(places[0]).toEqual({ path: "/h/u/dev/game", use: "files" });
    expect(places.some((p) => p.path.endsWith("/.git"))).toBe(false);
  });

  test("never the home itself, nor the folders the user keeps their own files in", () => {
    const places = agentWritePlaces({
      ...base,
      workspaceRoot: "/h/u/repo/.claude/worktrees/att-1",
      repoGitDir: "/h/u/repo/.git",
    });
    for (const no of [
      "/h/u",
      "/h/u/Downloads",
      "/h/u/Documents",
      "/h/u/Movies",
      "/h/u/Desktop",
      "/h/u/repo",
    ])
      expect(places.map((p) => p.path)).not.toContain(no);
  });
});

describe("the delivered value", () => {
  test("round-trips", () => {
    const places = [
      { path: "/a b", use: "files" as const },
      { path: "/c", use: "tools" as const },
    ];
    expect(decodeWritePlaces(encodeWritePlaces(places))).toEqual(places);
  });

  test("a value that is no list of absolute paths throws", () => {
    expect(() => decodeWritePlaces("nope")).toThrow();
    expect(() => decodeWritePlaces("[]")).toThrow();
    expect(() => decodeWritePlaces('["/a"]')).toThrow();
    expect(() =>
      decodeWritePlaces('[{"path":"relative","use":"files"}]'),
    ).toThrow();
    expect(() => decodeWritePlaces('[{"path":"/a","use":"x"}]')).toThrow();
  });
});
