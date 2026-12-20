import { describe, expect, test } from "bun:test";
import { agentWritePlaces } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import {
  agentSandboxDecision,
  agentSandboxSettings,
  agentSandboxSupport,
} from "./settings";

const places = agentWritePlaces({
  workspaceRoot: "/h/u/repo/.claude/worktrees/att-1",
  scratchDir: "/tmp/equin-scratch/conv-1",
  dataRoot: "/h/u/.equin",
  outputDir: "/h/u/agents",
  repoGitDir: "/h/u/repo/.git",
  home: "/h/u",
});

describe("agentSandboxSettings", () => {
  const s = agentSandboxSettings(places) as {
    enabled: boolean;
    failIfUnavailable: boolean;
    allowUnsandboxedCommands: boolean;
    excludedCommands: string[];
    filesystem: { allowWrite: string[] };
    network: {
      allowLocalBinding: boolean;
      allowUnixSockets: string[];
      allowMachLookup: string[];
    };
  };

  test("no way out, and only push runs outside", () => {
    expect(s.enabled).toBe(true);
    expect(s.failIfUnavailable).toBe(true);
    expect(s.allowUnsandboxedCommands).toBe(false);
    expect(s.excludedCommands).toEqual(["./equin push *"]);
  });

  test("the write list is the launch's list, every place of it, /tmp in both spellings", () => {
    expect(s.filesystem.allowWrite).toEqual([
      ...places.flatMap((p) =>
        p.path === "/tmp" ? ["/tmp", "/private/tmp"] : [p.path],
      ),
    ]);
    for (const p of places) expect(s.filesystem.allowWrite).toContain(p.path);
    expect(s.filesystem.allowWrite).not.toContain("/h/u");
    expect(s.filesystem.allowWrite).not.toContain("/h/u/repo");
  });

  test("sockets: the same places plus the per-user temp dir; localhost open", () => {
    expect(s.network.allowLocalBinding).toBe(true);
    expect(s.network.allowMachLookup).toEqual(["com.apple.FSEvents"]);
    expect(s.network.allowUnixSockets).toEqual([
      ...s.filesystem.allowWrite,
      "/var/folders",
      "/private/var/folders",
    ]);
  });
});

describe("agentSandboxSupport", () => {
  test("macOS only, with the reason elsewhere", () => {
    expect(agentSandboxSupport("darwin")).toEqual({ supported: true });
    const linux = agentSandboxSupport("linux");
    expect(linux.supported).toBe(false);
    if (!linux.supported) expect(linux.reason).toMatch(/macOS only.*linux/);
  });
});

describe("agentSandboxDecision", () => {
  const on = {
    bySwitch: true,
    ownSandbox: false,
    enabled: true,
    platform: "darwin",
  };
  test("on only when the workspace asks, the launch has none of its own and the switch is on", () => {
    expect(agentSandboxDecision(on)).toEqual({ kind: "on" });
    expect(agentSandboxDecision({ ...on, enabled: false })).toEqual({
      kind: "off",
    });
    expect(agentSandboxDecision({ ...on, bySwitch: false })).toEqual({
      kind: "off",
    });
    expect(agentSandboxDecision({ ...on, ownSandbox: true })).toEqual({
      kind: "off",
    });
  });
  test("on Linux the switch refuses the start, and is not asked when off", () => {
    expect(agentSandboxDecision({ ...on, platform: "linux" }).kind).toBe(
      "refused",
    );
    expect(
      agentSandboxDecision({ ...on, platform: "linux", enabled: false }),
    ).toEqual({ kind: "off" });
  });
});
