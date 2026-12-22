import { describe, expect, test } from "bun:test";
import { inFolder, judgeFolder, tildePath } from "./judge";

const home = "/h/u";
const host = {
  home,
  // `.ssh` is a link to a dotfiles folder here.
  signed: ["/h/u/.ssh", "/h/u/Library", "/h/u/.claude", "/h/u/dots/ssh"],
  closed: [
    { path: "/h/u/dev/repo", why: "the main checkout", guarded: false },
    { path: "/h/u/.equin", why: "the app's own data", guarded: false },
    {
      path: "/h/u/Library/Application Support/equin/folder-grants",
      why: "the record",
      guarded: true,
    },
  ],
};
const judge = (path: string) => judgeFolder(path, host);

describe("judgeFolder", () => {
  test("a folder in the home, or outside it, takes a click", () => {
    for (const path of ["/h/u/Downloads", "/h/u/dev/other", "/opt/tools"])
      expect(judge(path)).toEqual({ kind: "askable", level: "approved" });
  });

  test("the home and what opens the rest take Touch ID, in any case", () => {
    for (const path of [
      "/h/u",
      "/H/U",
      "/h/u/.ssh",
      "/h/u/.ssh/keys",
      "/h/u/Library",
      "/h/u/library/Fonts",
      "/h/u/.claude/skills",
      // Holds the record, which stays closed inside it.
      "/h/u/Library/Application Support/equin",
    ])
      expect(judge(path)).toEqual({ kind: "askable", level: "signed" });
    expect(judge("/h/u/.sshd")).toEqual({ kind: "askable", level: "approved" });
  });

  test("what holds the home is refused", () => {
    for (const path of ["/", "/h"]) expect(judge(path).kind).toBe("refused");
  });

  test("a closed place, inside one, or a folder holding one is refused", () => {
    for (const path of [
      "/h/u/dev/repo",
      "/h/u/Dev/Repo/plugins",
      "/h/u/.equin/state",
      "/h/u/dev",
      "/h/u/Library/Application Support/equin/folder-grants/x",
    ])
      expect(judge(path).kind).toBe("refused");
  });

  test("a name the CLI would read as a pattern is refused", () => {
    for (const path of ["/h/u/a*", "/h/u/[x]", "/h/u/{a,b}", "/h/u/a\nb"])
      expect(judge(path).kind).toBe("refused");
  });
});

test("a signed place that is a link takes Touch ID by what it leads to, and so does a folder holding that", () => {
  for (const path of ["/h/u/dots/ssh", "/h/u/dots/ssh/keys", "/h/u/dots"])
    expect(judge(path)).toEqual({ kind: "askable", level: "signed" });
});

test("inFolder and tildePath keep to whole names", () => {
  expect(inFolder("/a/bc", "/a/b")).toBe(false);
  expect(inFolder("/a/b/c", "/a/b")).toBe(true);
  expect(inFolder("/x", "/")).toBe(true);
  expect(tildePath("/h/u", home)).toBe("~");
  expect(tildePath("/h/u/x", home)).toBe("~/x");
  expect(tildePath("/h/user2", home)).toBe("/h/user2");
});
