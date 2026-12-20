import { describe, expect, test } from "bun:test";
import { AgentOutputFolderError, checkedAgentOutputFolder } from "./folder";

const host = {
  home: "/h/u",
  closed: [
    { path: "/h/u/__A__/dev/repo", what: "the checkout" },
    { path: "/h/u/data", what: "the data root" },
  ],
};
const check = (folder: string) => checkedAgentOutputFolder(folder, host);

describe("checkedAgentOutputFolder", () => {
  test("expands ~ and normalizes", () => {
    expect(check("~/equin-agents")).toBe("/h/u/equin-agents");
    expect(check("~/__A__/agents/")).toBe("/h/u/__A__/agents");
    expect(check("/Volumes/x/./out/../agents")).toBe("/Volumes/x/agents");
  });

  test("refuses the home folder itself, and a folder holding it", () => {
    for (const folder of ["~", "~/", "/h/u", "/h", "/"])
      expect(() => check(folder)).toThrow(AgentOutputFolderError);
  });

  test("refuses a folder that holds a checkout, and the data root", () => {
    expect(() => check("~/__A__/dev")).toThrow(/holds the checkout/);
    expect(() => check("~/__A__")).toThrow(/holds the checkout/);
    expect(() => check("~/data")).toThrow(/is inside the data root/);
    expect(() => check("~/data/main-slots/a/out")).toThrow(
      /is inside the data root/,
    );
  });

  test("refuses a folder inside a checkout, the checkout itself included", () => {
    expect(() => check("~/__A__/dev/repo")).toThrow(/inside the checkout/);
    expect(() => check("~/__A__/dev/repo/out")).toThrow(/inside the checkout/);
    expect(() => check("~/__A__/dev/repo/.claude/worktrees/att-1/out")).toThrow(
      /inside the checkout/,
    );
  });

  test("a sibling whose name starts like a checkout's is fine", () => {
    expect(check("~/__A__/dev/repo-agents")).toBe("/h/u/__A__/dev/repo-agents");
  });

  test("refuses an empty or relative value", () => {
    expect(() => check("")).toThrow(/empty/);
    expect(() => check("agents")).toThrow(/absolute/);
  });
});
