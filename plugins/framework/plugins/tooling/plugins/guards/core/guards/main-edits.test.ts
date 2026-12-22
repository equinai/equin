import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderGrantsDir } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { createContext } from "../context";
import type { Verdict } from "../types";
import { mainEditsGuard } from "./main-edits";

// A deliberately fake repo root (not under /Users — see paths:no-hardcoded-paths).
const REPO = "/r/repo";
const WT = `${REPO}/.claude/worktrees/att-123-abcd`;
const OTHER_WT = `${REPO}/.claude/worktrees/att-999-zzzz`;

function verdict(filePath: string, cwd: string): Verdict {
  // Synchronous check; the fake cwd never holds a bypass token file.
  return mainEditsGuard.check(
    { file_path: filePath },
    createContext(cwd),
  ) as Verdict;
}
const blocks = (f: string, cwd: string) => verdict(f, cwd).kind === "deny";
function denyReason(f: string, cwd: string): string {
  const v = verdict(f, cwd);
  return v.kind === "deny" ? v.reason : "";
}

describe("the launch's write list", () => {
  // Fake paths, outside `/tmp` (which every session may write, and where a
  // test run's own temp dir lives): a path that does not exist is judged as
  // spelled.
  const home = "/r/home";
  const workspace = "/r/workspaces/att-1";
  const output = `${home}/agents`;
  const scratch = "/r/scratch/conv-1";
  const launchPlaces = {
    outputDir: output,
    writePlaces: [
      { path: workspace, use: "files" as const },
      { path: scratch, use: "files" as const },
      { path: "/tmp", use: "files" as const },
      { path: output, use: "files" as const },
      { path: join(home, ".claude"), use: "tools" as const },
      { path: join(home, "data"), use: "tools" as const },
    ],
  };
  const check = (input: { file_path?: string; notebook_path?: string }) =>
    mainEditsGuard.check(
      input,
      createContext(
        workspace,
        "test",
        [],
        undefined,
        null,
        null,
        workspace,
        scratch,
        launchPlaces,
      ),
    ) as Verdict;
  const allowed = (v: Verdict) => v.kind === "allow";
  const reason = (v: Verdict) => (v.kind === "deny" ? v.reason : "");

  test("allows a file under the output folder", () => {
    expect(allowed(check({ file_path: join(output, "films/x.md") }))).toBe(
      true,
    );
  });

  test("a place reached through a link is that place: /tmp is /private/tmp on macOS", () => {
    expect(allowed(check({ file_path: "/private/tmp/x/y.txt" }))).toBe(true);
  });

  test("allows the workspace, scratch and /tmp", () => {
    for (const f of [
      join(workspace, "a.ts"),
      join(scratch, "log.txt"),
      "/tmp/x/y.txt",
    ])
      expect(allowed(check({ file_path: f }))).toBe(true);
  });

  test("refuses a file elsewhere in the home, and says where files go", () => {
    const v = check({ file_path: join(home, "Documents/x.md") });
    expect(allowed(v)).toBe(false);
    expect(reason(v)).toContain(`$${envName("SCRATCH")}`);
    expect(reason(v)).toContain(scratch);
    expect(reason(v)).toContain(`$${envName("OUTPUT")}/<topic>/`);
    expect(reason(v)).toContain(`${output}/<topic>/`);
  });

  test("a place the list keeps for tools stays closed to an edit, and is not advertised", () => {
    for (const f of [
      join(home, ".claude/settings.json"),
      join(home, "data/state/config/main/x.jsonc"),
    ]) {
      const v = check({ file_path: f });
      expect(allowed(v)).toBe(false);
      expect(reason(v)).not.toContain(`${join(home, ".claude")},`);
    }
  });

  test("a sibling whose name starts like a place's is refused", () => {
    expect(allowed(check({ file_path: join(home, "agents-old/x.md") }))).toBe(
      false,
    );
  });

  test("the record of granted folders is refused inside a granted folder too", () => {
    const record = `${folderGrantsDir(HOME_DIR, process.platform)}/x/equin.json`;
    const v = mainEditsGuard.check(
      { file_path: record },
      createContext(
        workspace,
        "test",
        [],
        undefined,
        null,
        null,
        workspace,
        scratch,
        {
          outputDir: output,
          writePlaces: [{ path: HOME_DIR, use: "files" as const }],
        },
      ),
    ) as Verdict;
    expect(v.kind).toBe("deny");
    expect(v.kind === "deny" ? v.reason : "").toContain("the user granted");
  });

  test("a NotebookEdit is judged by its notebook_path", () => {
    expect(
      allowed(check({ notebook_path: join(home, "Documents/n.ipynb") })),
    ).toBe(false);
    expect(allowed(check({ notebook_path: join(output, "nb/n.ipynb") }))).toBe(
      true,
    );
  });

  test("a session no app launched keeps its short list: the output folder is not on it", () => {
    const human = mainEditsGuard.check(
      { file_path: join(output, "films/x.md") },
      createContext(workspace),
    ) as Verdict;
    expect(allowed(human)).toBe(false);
    expect(reason(human)).not.toContain(`$${envName("OUTPUT")}`);
  });
});

describe("main-edits guard", () => {
  describe("boundary is the worktree root, not raw cwd", () => {
    test("allows edits under the worktree root when cwd IS the root", () => {
      expect(blocks(`${WT}/research/doc.md`, WT)).toBe(false);
    });

    test("allows sibling-dir edits when cwd is a worktree SUBDIRECTORY (2026-07-07 false positive)", () => {
      expect(blocks(`${WT}/research/doc.md`, `${WT}/gateway`)).toBe(false);
    });

    test("allows deep edits from a deep unrelated cwd inside the same worktree", () => {
      expect(
        blocks(
          `${WT}/plugins/a/core/index.ts`,
          `${WT}/plugins/b/web/components`,
        ),
      ).toBe(false);
    });

    test("outside a worktree, cwd itself is the boundary", () => {
      expect(blocks("/some/dir/file.ts", "/some/dir")).toBe(false);
      expect(blocks("/elsewhere/file.ts", "/some/dir")).toBe(true);
    });
  });

  describe("main-checkout edits stay blocked, with a correctly re-based hint", () => {
    test("blocked from the worktree root", () => {
      const reason = denyReason(`${REPO}/plugins/foo/core/index.ts`, WT);
      expect(reason).toContain(`Edit \`${WT}/plugins/foo/core/index.ts\``);
    });

    test("blocked from a worktree subdirectory — hint re-bases onto the worktree ROOT, not cwd", () => {
      const reason = denyReason(
        `${REPO}/plugins/foo/core/index.ts`,
        `${WT}/gateway`,
      );
      expect(reason).toContain(`Edit \`${WT}/plugins/foo/core/index.ts\``);
      // The old bug composed the suggestion onto cwd: <wt>/gateway/.claude/worktrees/...
      expect(reason).not.toContain(`${WT}/gateway/.claude/`);
      expect(reason).not.toContain(`${WT}/gateway/plugins/`);
    });
  });

  describe("another agent's worktree", () => {
    test("blocked, and the hint never composes a re-based nonsense path", () => {
      const reason = denyReason(`${OTHER_WT}/plugins/foo.ts`, `${WT}/gateway`);
      expect(reason).not.toBe("");
      expect(reason).not.toContain(`${WT}/.claude/worktrees/`);
    });
  });

  describe("standing allowances are unaffected", () => {
    test("/tmp", () => {
      expect(blocks("/tmp/scratch/x.md", `${WT}/gateway`)).toBe(false);
    });

    test("/private/tmp — macOS-resolved scratchpad (2026-07-08 false positive)", () => {
      // /tmp is a symlink to /private/tmp on macOS, so the harness scratchpad
      // surfaces as /private/tmp/claude-501/.../scratchpad/...
      expect(
        blocks(
          "/private/tmp/claude-501/session/scratchpad/gen_funk.py",
          `${WT}/gateway`,
        ),
      ).toBe(false);
    });
  });

  describe("declared data dirs handed in by the entry point", () => {
    // Stands in for `prototypesDir.path`: the guard never spells the directory
    // itself, so the test doesn't either — what it pins is the prefix rule.
    const DATA = "/r/data/apps/prototypes";
    const dirVerdict = (f: string): Verdict =>
      mainEditsGuard.check(
        { file_path: f },
        createContext(`${WT}/gateway`, "test", [DATA]),
      ) as Verdict;

    test("allows a write inside the declared dir (2026-08-18 false positive)", () => {
      // The block that started this: prototypes/CLAUDE.md sends every agent to
      // this tree, and the guard refused every write into it.
      expect(dirVerdict(`${DATA}/sketch-roll/index.html`).kind).toBe("allow");
    });

    test("allows the directory itself", () => {
      expect(dirVerdict(DATA).kind).toBe("allow");
    });

    test("a sibling whose name merely starts with it stays blocked", () => {
      expect(dirVerdict(`${DATA}-evil/index.html`).kind).toBe("deny");
    });

    test("with none handed in, the same path is blocked", () => {
      expect(blocks(`${DATA}/sketch-roll/index.html`, `${WT}/gateway`)).toBe(
        true,
      );
    });

    test("the denial names the dirs that WERE allowed", () => {
      const v = dirVerdict(`${DATA}-evil/index.html`);
      expect(v.kind === "deny" && v.reason).toContain(DATA);
    });
  });
});

describe("main-edits guard in a launch-named workspace", () => {
  const SCRATCH = "/s/state/workspaces/att-1-abcd";
  const launched = (f: string, cwd: string) =>
    mainEditsGuard.check(
      { file_path: f },
      createContext(cwd, "s", [], undefined, null, null, SCRATCH),
    ) as Verdict;

  test("a scratch agent edits anywhere in its workspace, from a subdirectory cwd", () => {
    expect(
      launched(`${SCRATCH}/out/score.xml`, `${SCRATCH}/sub`).kind,
    ).not.toBe("deny");
  });

  test("an edit outside it is refused, pointing back at the workspace", () => {
    const v = launched(`${REPO}/plugins/x.ts`, `${SCRATCH}/sub`);
    expect(v.kind).toBe("deny");
    expect(v.kind === "deny" && v.reason).toContain(`workspace ${SCRATCH}`);
  });
});

// An edit is judged where it REALLY lands: a path spelled inside the
// workspace can reach main through a link (task-1797363046).
describe("main-edits guard follows symlinks into main", () => {
  const base = mkdtempSync(join(tmpdir(), "main-edits-links-"));
  // The repo is reached through a link (`spelled` → `real`), so the
  // workspace has two spellings and the guard must compare real paths.
  mkdirSync(join(base, "real"));
  symlinkSync(join(base, "real"), join(base, "spelled"));
  const repo = join(base, "spelled", "repo");
  const wt = join(repo, ".claude/worktrees/att-123-abcd");
  mkdirSync(join(wt, "research"), { recursive: true });
  mkdirSync(join(repo, "plugins"), { recursive: true });
  symlinkSync(repo, join(base, "alias"));
  symlinkSync(join(repo, "plugins"), join(wt, "m"));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  test("an edit through a link the agent made in its worktree is refused, re-based in the hint", () => {
    const reason = denyReason(`${wt}/m/a.ts`, wt);
    expect(reason).toContain(`${wt}/plugins/a.ts`);
  });

  test("an edit through a link to main elsewhere is refused", () => {
    expect(blocks(`${base}/alias/plugins/a.ts`, wt)).toBe(true);
  });

  test("an edit in the worktree passes, whichever way it is spelled", () => {
    expect(realpathSync(wt)).not.toBe(wt);
    expect(blocks(`${wt}/research/doc.md`, wt)).toBe(false);
    expect(blocks(`${realpathSync(wt)}/research/doc.md`, wt)).toBe(false);
  });

  // Judged by the allowances for where it lands (the fixture sits under the
  // temp dir, so the /tmp allowance would pass it here — the landing is what
  // is checked).
  test("a link in the worktree to elsewhere is not the workspace", () => {
    mkdirSync(join(base, "elsewhere"));
    symlinkSync(join(base, "elsewhere"), join(wt, "out"));
    expect(createContext(wt).landingOf(`${wt}/out/a.ts`)).toEqual({
      kind: "elsewhere",
      real: join(realpathSync(base), "elsewhere/a.ts"),
    });
  });
});
