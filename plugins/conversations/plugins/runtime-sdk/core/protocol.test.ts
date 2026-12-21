import { describe, expect, test } from "bun:test";
import { AgentLaunchOptionsSchema } from "./protocol";

const file = {
  cwd: "/w",
  claudeBin: "/bin/claude",
  model: null,
  effort: null,
  settings: {},
  settingSources: ["user", "project", "local"],
  mcpServers: null,
  strictMcpConfig: false,
  resume: null,
  resumeAt: null,
  resumeDropsTurn: null,
  fork: false,
  sessionId: "s",
  prompt: null,
};

describe("AgentLaunchOptionsSchema", () => {
  test("an options file written before launches named a guards root reads with its cwd as the root", () => {
    expect(AgentLaunchOptionsSchema.parse(file).guardsRoot).toBe("/w");
  });

  test("a named guards root is kept", () => {
    expect(
      AgentLaunchOptionsSchema.parse({ ...file, guardsRoot: "/repo" })
        .guardsRoot,
    ).toBe("/repo");
  });

  test("a file written before the sandbox switch: decided by it only when its guards root is its own cwd", () => {
    // Older than guardsRoot: cannot say, so not by the switch.
    expect(AgentLaunchOptionsSchema.parse(file).bashSandboxBySwitch).toBe(
      false,
    );
    expect(
      AgentLaunchOptionsSchema.parse({ ...file, guardsRoot: "/w" })
        .bashSandboxBySwitch,
    ).toBe(true);
    expect(
      AgentLaunchOptionsSchema.parse({ ...file, guardsRoot: "/repo" })
        .bashSandboxBySwitch,
    ).toBe(false);
    expect(
      AgentLaunchOptionsSchema.parse({
        ...file,
        guardsRoot: "/w",
        bashSandboxBySwitch: false,
      }).bashSandboxBySwitch,
    ).toBe(false);
    expect(AgentLaunchOptionsSchema.parse(file).bashSandbox).toBeNull();
  });

  test("a file written before workspaces described their sandbox was a worktree's: push outside, no folder of its own", () => {
    expect(
      AgentLaunchOptionsSchema.parse({ ...file, guardsRoot: "/w" })
        .bashSandboxWorkspace,
    ).toEqual({ pushOutside: true, toolPlaces: [] });
    expect(
      AgentLaunchOptionsSchema.parse({
        ...file,
        bashSandboxBySwitch: true,
        bashSandboxWorkspace: { pushOutside: false, toolPlaces: ["/g"] },
      }).bashSandboxWorkspace,
    ).toEqual({ pushOutside: false, toolPlaces: ["/g"] });
  });
});
