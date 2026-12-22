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
  userTempDir: "/private/var/folders/aa/bb/T",
  workspaceToolPlaces: [],
  grantedFolders: ["/h/u/Library"],
});

const RECORD = "/h/u/Library/Application Support/equin/folder-grants";
const host = { denied: [RECORD] };

describe("agentSandboxSettings", () => {
  const s = agentSandboxSettings(places, { ...host, pushOutside: true }) as {
    enabled: boolean;
    failIfUnavailable: boolean;
    allowUnsandboxedCommands: boolean;
    excludedCommands: string[];
    filesystem: {
      allowWrite: string[];
      denyWrite: string[];
      disabled: boolean;
    };
    network: {
      allowLocalBinding: boolean;
      allowAllUnixSockets: boolean;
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

  test("a workspace that does not land by push runs nothing outside", () => {
    expect(
      agentSandboxSettings(places, { ...host, pushOutside: false })
        .excludedCommands,
    ).toEqual([]);
  });

  test("every weakening switch is set strict, so the user's settings file cannot turn one on", () => {
    expect(s.filesystem.disabled).toBe(false);
    expect(s.network.allowAllUnixSockets).toBe(false);
    expect(s).toMatchObject({
      enableWeakerNestedSandbox: false,
      enableWeakerNetworkIsolation: false,
      allowAppleEvents: false,
      allowNestedUserNamespaces: false,
      allowNewRepositories: false,
    });
  });

  test("the write list is the launch's list, every place of it, /tmp and /var in both spellings", () => {
    expect(s.filesystem.allowWrite).toEqual([
      ...places.flatMap((p) =>
        p.path === "/tmp"
          ? ["/tmp", "/private/tmp"]
          : p.path === "/private/var/folders/aa/bb/T"
            ? [p.path, "/var/folders/aa/bb/T"]
            : [p.path],
      ),
    ]);
    expect(s.filesystem.allowWrite).not.toContain("/h/u/.claude");
    expect(s.filesystem.allowWrite).not.toContain("/h/u/.claude.json");
    for (const p of places) expect(s.filesystem.allowWrite).toContain(p.path);
    expect(s.filesystem.allowWrite).not.toContain("/h/u");
    expect(s.filesystem.allowWrite).not.toContain("/h/u/repo");
  });

  test("the record of granted folders stays closed, inside a granted folder too", () => {
    expect(s.filesystem.allowWrite).toContain("/h/u/Library");
    expect(s.filesystem.denyWrite).toEqual([RECORD]);
  });

  test("a declared folder under /var is allowed by its real path too", () => {
    const s2 = agentSandboxSettings([{ path: "/var/tmp/x", use: "tools" }], {
      ...host,
      pushOutside: false,
    }) as { filesystem: { allowWrite: string[] } };
    expect(s2.filesystem.allowWrite).toEqual([
      "/var/tmp/x",
      "/private/var/tmp/x",
    ]);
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
