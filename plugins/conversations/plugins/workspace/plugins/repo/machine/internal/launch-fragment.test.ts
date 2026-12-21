import { expect, test } from "bun:test";
import { repoLaunchFragment } from "./launch-fragment";

test("a repo launch loads the repository's own settings, adds the app's MCP server non-strictly, carries the guards, and is sandboxed by the switch with the folders the user declared and nothing run outside", () => {
  expect(
    repoLaunchFragment({
      mcpUrl: "http://x/api/mcp/c",
      guardsRoot: "/app",
      toolPlaces: ["/h/u/Library/Application Support/Godot"],
    }),
  ).toEqual({
    settingSources: ["user", "project", "local"],
    mcpServers: { equin: { type: "http", url: "http://x/api/mcp/c" } },
    strictMcpConfig: false,
    guards: { from: "launch", root: "/app" },
    settings: {},
    bashSandboxBySwitch: {
      pushOutside: false,
      toolPlaces: ["/h/u/Library/Application Support/Godot"],
    },
  });
});
