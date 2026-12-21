/**
 * A click never opens a box window: the box checks a signature a click never
 * makes. `box.window` as this plugin declares it, through the engine's real
 * request and approval, on the REAL worktree DB in a rolled-back transaction.
 */
import { expect, test } from "bun:test";
import { worktreeDbScenario } from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import { clickApprove } from "@plugins/auth/plugins/privileged-access/server/testing";
import { boxWindow } from "./windows";

test("a click on box.window is refused", async () => {
  await worktreeDbScenario(async (tx) => {
    const out = await clickApprove(tx, boxWindow, {
      server: "srv-1",
      serverName: "ms-a2",
      tier: 3,
    });
    expect(out).toEqual({
      kind: "refused",
      level: "signed",
      message:
        "To run commands as root on ms-a2 (tier 3) opens only with a passkey's signature (Touch ID or the Mac password).",
    });
  });
});
