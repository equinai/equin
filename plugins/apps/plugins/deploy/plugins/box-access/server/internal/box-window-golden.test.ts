/**
 * The signed bytes of a box window, and the gate that verifies them, pinned
 * against fixtures captured from the code BEFORE the permission registry
 * (the per-kind `boxWindowStatement`): the same grant must sign the same
 * bytes, and the box's generated gate must be the same script.
 *
 * A failure here means the user's boxes would refuse main's windows, or
 * accept something else: fix the code, never the fixture.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  canonicalJson,
  grantStatement,
} from "@plugins/auth/plugins/privileged-access/core";
import { windowGateScript } from "../../core/internal/window-gate";
import statements from "./box-window-statement.golden.json";
import gate from "./window-gate.golden.json";
import { boxWindow, BoxWindowScopeSchema } from "./windows";

describe("box.window: golden signed bytes", () => {
  test("the fixture holds every shape of window", () => {
    expect(statements.cases.length).toBe(33);
    const shapes = new Set(
      statements.cases.map(
        (c) => `${c.grant.tier}:${c.grant.site === null ? "server" : "site"}`,
      ),
    );
    expect([...shapes].sort()).toEqual(["2:site", "3:server", "3:site"]);
  });

  for (const c of statements.cases)
    test(c.name, () => {
      if (boxWindow.signedScope === undefined)
        throw new Error("box.window declares no signedScope");
      // The scope as a grant stores it (the server's name is not signed).
      const scope = BoxWindowScopeSchema.parse({
        server: c.grant.server,
        serverName: "a name the statement never holds",
        ...(c.grant.site === null ? {} : { site: c.grant.site }),
        tier: c.grant.tier,
      });
      const built = grantStatement(
        {
          id: c.grant.id,
          permission: boxWindow.id,
          conversationId: c.grant.conversationId,
          taskId: c.grant.taskId,
          reason: c.grant.reason,
          minutes: c.grant.minutes,
          uses: "window",
          signedScope: boxWindow.signedScope(scope, {
            conversationId: c.grant.conversationId,
            taskId: c.grant.taskId,
          }),
        },
        new Date(c.issuedAt),
        c.site,
      );
      expect(canonicalJson(built)).toBe(c.statement);
    });
});

describe("window-gate: the generated script is the one the boxes run", () => {
  test("byte for byte (sha256 and length)", () => {
    const script = windowGateScript();
    expect(Buffer.byteLength(script, "utf8")).toBe(gate.bytes);
    expect(createHash("sha256").update(script, "utf8").digest("hex")).toBe(
      gate.sha256,
    );
  });
});
