import type { DbExecutor } from "@plugins/database/server";
import {
  privilegedAuditIdKind,
  type AuditEvent,
  type PrivilegedGrantId,
} from "../../core";
import { _privilegedAudit } from "./tables";

/** Append one line to the privileged-access audit. */
export async function audit(
  exec: DbExecutor,
  event: AuditEvent,
  detail: string,
  opts: { grantId?: PrivilegedGrantId; nonce?: string; at?: Date } = {},
): Promise<void> {
  await exec.insert(_privilegedAudit).values({
    id: privilegedAuditIdKind.mint(),
    at: opts.at ?? new Date(),
    event,
    detail,
    grantId: opts.grantId ?? null,
    nonce: opts.nonce ?? null,
  });
}

/** The user took back something they had always allowed: `what` as they read it. */
export async function recordAlwaysRemoved(
  exec: DbExecutor,
  permission: string,
  what: string,
): Promise<void> {
  await audit(
    exec,
    "always.removed",
    `${permission}: no longer always allowed: ${what}`,
  );
}
