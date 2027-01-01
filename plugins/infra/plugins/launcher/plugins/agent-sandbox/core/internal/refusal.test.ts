import { describe, expect, test } from "bun:test";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import type { WritePlace } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import {
  isSandboxLimit,
  refusalPlaceOf,
  refusedWrites,
  sandboxRefusalHint,
  sandboxRefusalOf,
} from "./refusal";

const places: WritePlace[] = [
  { path: "/h/u/repo/wt", use: "files" },
  { path: "/tmp/equin-scratch/conv-1", use: "files" },
  { path: "/tmp", use: "files" },
  { path: "/h/u/agents", use: "files" },
  { path: "/h/u/.equin", use: "tools" },
];
const at = {
  command: "mkdir /h/u/x",
  places,
  scratchDir: "/tmp/equin-scratch/conv-1",
  outputDir: "/h/u/agents",
  pushOutside: true,
};

describe("sandboxRefusalOf", () => {
  test("a failed call: the measured shapes", () => {
    expect(
      sandboxRefusalOf(
        "Exit code 1\nmkdir: /h/u/x: Operation not permitted",
        true,
      ),
    ).toEqual({
      paths: ["/h/u/x"],
      line: "mkdir: /h/u/x: Operation not permitted",
      operation: null,
    });
    expect(
      sandboxRefusalOf(
        "Traceback (most recent call last):\nPermissionError: [Errno 1] Operation not permitted: '/h/u/my file'",
        true,
      )?.paths,
    ).toEqual(["/h/u/my file"]);
    expect(
      sandboxRefusalOf(
        "EPERM: operation not permitted, open '/h/u/a.txt'",
        true,
      )?.paths,
    ).toEqual(["/h/u/a.txt"]);
  });

  test("a refusal naming no path (ps)", () => {
    expect(
      sandboxRefusalOf(
        "Exit code 127\n(eval):1: operation not permitted: ps",
        true,
      ),
    ).toEqual({
      paths: [],
      line: "(eval):1: operation not permitted: ps",
      operation: null,
    });
  });

  test("a successful call is read for error-line shapes only", () => {
    expect(
      sandboxRefusalOf("mkdir: /h/u/x2: Operation not permitted\ndone", false)
        ?.paths,
    ).toEqual(["/h/u/x2"]);
    // A search result quoting the phrase is not a refusal.
    expect(
      sandboxRefusalOf(
        'docs/a.md:12:the tool says "Operation not permitted" when refused',
        false,
      ),
    ).toBeNull();
    expect(sandboxRefusalOf("hi", false)).toBeNull();
  });

  test("several lines: each path once, bounded", () => {
    const out = Array.from(
      { length: 9 },
      (_, i) => `touch: /h/u/f${String(i)}: Operation not permitted`,
    ).join("\n");
    expect(sandboxRefusalOf(out, true)?.paths).toHaveLength(5);
  });
});

describe("refusedWrites / refusalPlaceOf", () => {
  const of = (path: string) => ({
    paths: [path],
    line: "x",
    operation: "file-write-create",
  });
  test("a path inside the list is not a refused write", () => {
    expect(refusedWrites(of("/h/u/repo/wt/a"), places)).toEqual([]);
    expect(refusedWrites(of("/private/tmp/x"), places)).toEqual([]);
    expect(refusedWrites(of("/h/u/agents-other/a"), places)).toEqual([
      "/h/u/agents-other/a",
    ]);
  });
  test("grouped by the folder aimed at", () => {
    expect(refusalPlaceOf(of("/h/u/Downloads/a/b.mp4"), places, "/h/u")).toBe(
      "~/Downloads",
    );
    expect(refusalPlaceOf(of("/h/u/x"), places, "/h/u")).toBe("~");
    expect(refusalPlaceOf(of("/h/u/Downloads/a"), places, "/h/u")).toBe(
      "~/Downloads",
    );
    expect(refusalPlaceOf(of("/etc/hosts"), places, "/h/u")).toBe("/etc");
    expect(refusalPlaceOf(of("/x"), places, "/h/u")).toBe("/");
    expect(refusalPlaceOf(of("/usr/local/bin/x"), places, "/h/u")).toBe(
      "/usr/local",
    );
  });
  test("a cause without a folder outside the list has a row of its own", () => {
    const place = (paths: string[], operation: string | null) =>
      refusalPlaceOf({ paths, line: "x", operation }, places, "/h/u");
    expect(
      place(["/h/u/repo/wt/.claude/skills/plan/a"], "file-write-unlink"),
    ).toBe("write list: .claude");
    expect(place(["/h/u/repo/wt/a"], "file-write-create")).toBe(
      "write list: .",
    );
    expect(place([], "file-write-create")).toBe("file-write-create");
    // Whatever the words name: nothing says it was refused.
    expect(place(["/h/u/x"], null)).toBe("unconfirmed");
    expect(place([], null)).toBe("unconfirmed");
  });
});

describe("isSandboxLimit", () => {
  const limit = (operation: string | null) =>
    isSandboxLimit({ paths: [], line: "x", operation });
  test("what no setting opens, by what the kernel denied", () => {
    for (const op of ["forbidden-exec-sugid", "signal", "system-sched"])
      expect(limit(op)).toBe(true);
    for (const op of ["file-write-create", "file-read-data", "network-bind"])
      expect(limit(op)).toBe(false);
    expect(limit(null)).toBe(false);
  });
  test("the agent is told it is a limit and what to ask for, not where a file goes", () => {
    const hint = sandboxRefusalHint({
      ...at,
      refusal: {
        paths: ["/bin/ps"],
        line: "x",
        operation: "forbidden-exec-sugid",
      },
    });
    expect(hint).toContain("no setting opens that");
    expect(hint).toContain("./equin await");
    expect(hint).toContain('request_permission({ permission: "host.run"');
    expect(hint).not.toContain("folder.write");
  });
  test("a refused signal asks for process.stop", () => {
    const hint = sandboxRefusalHint({
      ...at,
      refusal: { paths: [], line: "x", operation: "signal" },
    });
    expect(hint).toContain('request_permission({ permission: "process.stop"');
    expect(hint).not.toContain("host.run");
  });
});

describe("sandboxRefusalHint", () => {
  test("a refused write names the path, scratch, output and the request", () => {
    const hint = sandboxRefusalHint({
      ...at,
      refusal: { paths: ["/h/u/x"], line: "x", operation: null },
    });
    expect(hint).toContain("/h/u/x is outside it");
    expect(hint).toContain(
      `$${envName("SCRATCH")} (/tmp/equin-scratch/conv-1)`,
    );
    expect(hint).toContain(
      `$${envName("OUTPUT")}/<topic>/ (/h/u/agents/<topic>/`,
    );
    expect(hint).toContain("request_permission(");
    expect(hint).toContain("folder.write");
  });
  test("no refused write: what else the sandbox refuses, and the push shape", () => {
    const hint = sandboxRefusalHint({
      ...at,
      refusal: { paths: [], line: "x", operation: null },
    });
    expect(hint).toContain("ps or pgrep");
    expect(hint).toContain("./equin push");
    expect(hint).toContain(`$${envName("SCRATCH")}`);
  });
});

describe("a file Claude Code closes inside the list", () => {
  const skill = "/h/u/repo/wt/.claude/skills/plan/SKILL.md";
  const hint = (command: string, paths = [skill], pushOutside = true) =>
    sandboxRefusalHint({
      ...at,
      places: [...places, { path: "/h/u/repo/.git", use: "tools" }],
      pushOutside,
      command,
      refusal: { paths, line: "x", operation: "file-write-unlink" },
    });

  test("the path and the tool that can, no folder advice", () => {
    const note = hint("echo x > .claude/skills/plan/SKILL.md");
    expect(note).toContain(`cannot write ${skill}`);
    expect(note).toContain("use the Edit or Write tool");
    expect(note).not.toContain("half-way");
    expect(note).toContain('permission: "host.run"');
    for (const advice of ["folder.write", envName("SCRATCH")])
      expect(note).not.toContain(advice);
  });

  test("a git command that writes the tree: never repeat or abort, have it finished outside", () => {
    for (const command of [
      "git checkout main -- .",
      "cd x && git -C . merge b",
      "git cherry-pick abc",
      "git apply x.patch",
    ]) {
      expect(hint(command)).toContain("half-way");
      expect(hint(command)).toContain("finishes or undoes it");
      expect(hint(command)).not.toContain("temporary commit");
    }
    for (const command of [
      "git log; echo rebase",
      "cp x .claude/a; git diff $(git merge-base HEAD main)",
      "echo x > .claude/a; git commit -m 'fix merge order'",
    ]) {
      expect(hint(command)).not.toContain("half-way");
      expect(hint(command)).toContain("use the Edit or Write tool");
    }
  });

  test("a rebase: how to do the next one, where push runs outside", () => {
    for (const command of [
      "git fetch origin main && git rebase origin/main",
      "git pull --rebase",
    ])
      expect(hint(command)).toContain("temporary commit");
    expect(hint("git rebase main", [skill], false)).not.toContain("push");
  });

  test("a place the Edit tool cannot write either is not offered it", () => {
    expect(hint("touch a", ["/h/u/repo/.git/worktrees/b/HEAD"])).not.toContain(
      "Edit",
    );
  });
});

describe("no note is a dead end", () => {
  const cases: [string, string[], string | null][] = [
    ["a set-uid program", [], "forbidden-exec-sugid"],
    ["a signal", [], "signal"],
    ["a priority", [], "system-sched"],
    ["Chromium", [], "mach-register"],
    ["a limit nobody listed", [], "iokit-open"],
    ["a folder outside the list", ["/h/u/x"], "file-write-create"],
    ["a closed file", ["/h/u/repo/wt/.claude/skills/a"], "file-write-data"],
    ["nothing the log could name", [], null],
  ];
  for (const [what, paths, operation] of cases)
    for (const command of ["do it", "git rebase origin/main"])
      test(`${what} (${command}): names a permission to ask for`, () => {
        const hint = sandboxRefusalHint({
          ...at,
          command,
          refusal: { paths, line: "x", operation },
        });
        expect(hint).toContain("request_permission({ permission: ");
        expect(hint).not.toMatch(/report it|in a terminal/);
      });
});

describe("review additions", () => {
  test("zsh's refusal of a redirection in a call that succeeded", () => {
    expect(
      sandboxRefusalOf(
        "(eval):1: operation not permitted: /h/u/f.txt\ndone",
        false,
      )?.paths,
    ).toEqual(["/h/u/f.txt"]);
    expect(
      sandboxRefusalOf("zsh:3: operation not permitted: /h/u/g\nok", false)
        ?.paths,
    ).toEqual(["/h/u/g"]);
  });

  test("a refused push is told the call to type", () => {
    const refusal = sandboxRefusalOf(
      "error: cannot lock ref: Operation not permitted /h/u/repo/.git/x",
      true,
    )!;
    const hint = sandboxRefusalHint({
      ...at,
      refusal,
      command: 'cd . && ./equin push -m "x"',
    });
    expect(hint).toContain("whole Bash call");
    expect(sandboxRefusalHint({ ...at, refusal })).not.toContain(
      "whole Bash call",
    );
  });

  test("a workspace that does not land by push is told nothing about push", () => {
    const repo = { ...at, pushOutside: false };
    expect(
      sandboxRefusalHint({
        ...repo,
        refusal: { paths: [], line: "x", operation: null },
      }),
    ).not.toContain("equin push");
    expect(
      sandboxRefusalHint({
        ...repo,
        refusal: { paths: ["/h/u/x"], line: "x", operation: null },
        command: "./equin push -m x",
      }),
    ).not.toContain("whole Bash call");
  });

  test("in a registered repository, where the user declares a tool's folder", () => {
    const refusal = {
      paths: ["/h/u/Library/Application Support/Godot/x"],
      line: "x",
      operation: null,
    };
    const place = "Folders its tools write";
    expect(
      sandboxRefusalHint({ ...at, pushOutside: false, refusal }),
    ).toContain(place);
    expect(sandboxRefusalHint({ ...at, refusal })).not.toContain(place);
  });

  test("a path in the account's temp folder is inside the list in either spelling", () => {
    const withTemp: WritePlace[] = [
      ...places,
      { path: "/private/var/folders/aa/bb/T", use: "files" },
    ];
    const refusal = {
      paths: ["/var/folders/aa/bb/T/x"],
      line: "x",
      operation: null,
    };
    expect(refusedWrites(refusal, withTemp)).toEqual([]);
    expect(
      refusedWrites(
        { paths: ["/var/folders/aa/bb/C/x"], line: "x", operation: null },
        withTemp,
      ),
    ).toEqual(["/var/folders/aa/bb/C/x"]);
  });

  test("a refused write to Claude Code's settings is a write outside the list", () => {
    const refusal = sandboxRefusalOf(
      "(eval):1: operation not permitted: /h/u/.claude/settings.json",
      true,
    )!;
    expect(refusedWrites(refusal, places)).toEqual([
      "/h/u/.claude/settings.json",
    ]);
    expect(
      refusalPlaceOf(
        { ...refusal, operation: "file-write-data" },
        places,
        "/h/u",
      ),
    ).toBe("~/.claude");
  });
});

describe("a note names its call (2026-12-20: parallel batch notes read as a neighbour's)", () => {
  test("the command, on one line and clipped, and its refusal line", () => {
    const hint = sandboxRefusalHint({
      ...at,
      command: ": >> ~/.claude.json;\n  echo rc=$?",
      refusal: {
        paths: ["/h/u/.claude.json"],
        line: "(eval):1: operation not permitted: /h/u/.claude.json",
        operation: null,
      },
    });
    expect(hint).toStartWith(
      'Agent Bash sandbox, about the Bash call ": >> ~/.claude.json; echo rc=$?" (its output: "(eval):1: operation not permitted: /h/u/.claude.json"): ',
    );
    const long = sandboxRefusalHint({
      ...at,
      command: `mkdir ${"x".repeat(400)}`,
      refusal: { paths: [], line: "x", operation: null },
    });
    expect(long).toContain(`${"x".repeat(154)}…"`);
    expect(long).not.toContain("x".repeat(200));
  });
});
