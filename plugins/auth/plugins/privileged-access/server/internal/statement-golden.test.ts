/**
 * The signed bytes of main's own two permissions, pinned against a fixture
 * captured from the code BEFORE the permission registry (the per-kind
 * `mainWriteStatement` / `accountWriteStatement`): the same grant must sign
 * the same bytes through the registry's one envelope (`grantStatement`) and
 * each permission's declared `signedScope`.
 *
 * A failure here means a passkey would sign, and main verify, other bytes
 * than before: fix the code, never the fixture. (`box.window`'s twin is
 * box-access's `box-window-golden.test.ts`.)
 */
import { describe, expect, test } from "bun:test";
import { canonicalJson, grantStatement } from "../../core";
import { accountWrite } from "./account-write";
import { mainWrite } from "./main-write";
import golden from "./statement.golden.json";

type Case = (typeof golden.cases)[number];

/** What the permission declares it signs for the fixture's grant, built from the scope a grant of it stores. */
function signedScopeOf(grant: Case["grant"]) {
  const asker = { conversationId: grant.conversationId, taskId: grant.taskId };
  if (grant.kind === mainWrite.id) {
    if (mainWrite.signedScope === undefined) throw new Error("undeclared");
    return mainWrite.signedScope(mainWrite.scope.parse({}), asker);
  }
  if (grant.kind === accountWrite.id) {
    if (accountWrite.signedScope === undefined) throw new Error("undeclared");
    return accountWrite.signedScope(
      accountWrite.scope.parse({
        checkout: grant.checkout,
        providerId: grant.providerId,
      }),
      asker,
    );
  }
  throw new Error(
    `the fixture holds a ${grant.kind} case this test does not map`,
  );
}

describe("main.write / account.write: golden signed bytes", () => {
  test("the fixture holds both permissions", () => {
    expect(golden.cases.length).toBe(33);
    expect([...new Set(golden.cases.map((c) => c.grant.kind))].sort()).toEqual([
      "account.write",
      "main.write",
    ]);
  });

  for (const c of golden.cases)
    test(c.name, () => {
      const built = grantStatement(
        {
          id: c.grant.id,
          permission: c.grant.kind,
          conversationId: c.grant.conversationId,
          taskId: c.grant.taskId,
          reason: c.grant.reason,
          minutes: c.grant.minutes,
          uses: "window",
          signedScope: signedScopeOf(c.grant),
        },
        new Date(c.issuedAt),
        c.site,
      );
      expect(canonicalJson(built)).toBe(c.statement);
    });
});
