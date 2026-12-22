import type { DbExecutor } from "@plugins/database/server";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import {
  canonicalJson,
  grantStatement,
  type GrantLevel,
  type GrantScope,
} from "../../core";
import { ApprovalRefused, approveGrant } from "../internal/approve";
import { requestGrant } from "../internal/grants";
import type { AnyPermission } from "../internal/permissions";

/** What a plain click did to a waiting request. */
export type ClickOutcome = { level: GrantLevel } & (
  { kind: "opened" } | { kind: "refused"; message: string }
);

/**
 * Ask for `permission` and click Approve on it, through the engine's real
 * request and approval (inside the caller's rolled-back transaction): for a
 * plugin to prove its own permission does, or does not, open on a click.
 */
export async function clickApprove(
  tx: DbExecutor,
  permission: AnyPermission,
  scope: GrantScope,
): Promise<ClickOutcome> {
  const site = {
    origin: "http://main.test",
    rpId: "main.test",
  };
  const now = new Date("2026-12-08T10:00:00Z");
  const asked = await requestGrant(tx, {
    permission,
    scope,
    asker: {
      conversationId: conversationIdKind.mint(),
      taskId: taskIdKind.mint(),
    },
    reason: "a test's request",
    minutes: undefined,
    now,
  });
  if (asked.kind !== "requested")
    throw new Error(
      `clickApprove: ${permission.id} was not asked (${asked.kind})`,
    );
  const { grant } = asked;
  try {
    await approveGrant(
      tx,
      grant.id,
      {
        statement: canonicalJson(grantStatement(grant, now, site)),
        proof: { kind: "click" },
      },
      site,
      now,
      {
        permission: () => permission,
        scheduleExpiry: async () => {},
        deliver: async () => ({ kind: "delivered" }),
        deliverAlways: async () => {},
      },
    );
    return { kind: "opened", level: grant.level };
  } catch (err) {
    if (err instanceof ApprovalRefused)
      return { kind: "refused", level: grant.level, message: err.message };
    throw err;
  }
}
