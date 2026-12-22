import { and, eq, sql } from "drizzle-orm";
import type { DbExecutor } from "@plugins/database/server";
import {
  type GrantScope,
  type PermissionInfo,
  type PermissionLevel,
  type RaisedLevel,
} from "../../core";
import { audit } from "./audit";
import {
  declaredLevel,
  listPermissions,
  type AnyPermission,
} from "./permissions";
import { _privilegedGrants, _privilegedPermissionLevels } from "./tables";

/**
 * Hold the levels still for the rest of the caller's transaction: a raise, the
 * writing of a request and the opening of a click-approved one take it, so a
 * request is always either moved up by a raise or asked after it, and a click
 * never opens one the user raised meanwhile.
 */
export async function lockLevels(exec: DbExecutor): Promise<void> {
  await exec.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('privileged-access.levels'))`,
  );
}

/**
 * Whether the user may raise `permission` to Touch ID: not one that is always
 * signed already, and not one that is (or may be) noted — nobody is asked for
 * a noted call, and what enforces it reads no raise.
 */
function isRaisable(permission: AnyPermission): boolean {
  return permission.level !== "signed" && permission.noteWith === undefined;
}

/**
 * Who decides a grant of `permission` for `scope` now: its declared level, or
 * the user's raise above it. Never below the declared one. A raise holds even
 * once a newer build no longer lets the permission be raised.
 */
export async function currentLevel(
  exec: DbExecutor,
  permission: AnyPermission,
  scope: GrantScope,
): Promise<PermissionLevel> {
  const declared = declaredLevel(permission, scope);
  if (declared !== "approved") return declared;
  const [raise] = await exec
    .select({ level: _privilegedPermissionLevels.level })
    .from(_privilegedPermissionLevels)
    .where(eq(_privilegedPermissionLevels.permission, permission.id))
    .limit(1);
  return raise?.level ?? declared;
}

export type RaiseOutcome =
  { kind: "changed" } | { kind: "refused"; message: string };

/**
 * The user raises `permission` to `level`, or takes the raise back (null).
 * A raise also moves its waiting requests up, so none is left a click away;
 * taking it back leaves the waiting ones as they were asked. Run in a
 * transaction.
 */
export async function raisePermission(
  exec: DbExecutor,
  permission: AnyPermission,
  level: RaisedLevel | null,
  now: Date,
): Promise<RaiseOutcome> {
  await lockLevels(exec);
  if (level === null) {
    await exec
      .delete(_privilegedPermissionLevels)
      .where(eq(_privilegedPermissionLevels.permission, permission.id));
    await audit(exec, "level.changed", `${permission.id}: its own level`, {
      at: now,
    });
    return { kind: "changed" };
  }
  if (!isRaisable(permission))
    return {
      kind: "refused",
      message:
        permission.level === "signed"
          ? `${permission.id} already always asks for Touch ID.`
          : `${permission.id} asks nobody for some or all of what it covers: it cannot be raised.`,
    };
  await exec
    .insert(_privilegedPermissionLevels)
    .values({ permission: permission.id, level, changedAt: now })
    .onConflictDoUpdate({
      target: _privilegedPermissionLevels.permission,
      set: { level, changedAt: now },
    });
  await exec
    .update(_privilegedGrants)
    .set({ level })
    .where(
      and(
        eq(_privilegedGrants.permission, permission.id),
        eq(_privilegedGrants.state, "requested"),
      ),
    );
  await audit(exec, "level.changed", `${permission.id}: always Touch ID`, {
    at: now,
  });
  return { kind: "changed" };
}

/** The registry as the web reads it: every declared permission, with the user's raise. */
export async function permissionInfos(
  exec: DbExecutor,
  declared: readonly AnyPermission[] = listPermissions(),
): Promise<PermissionInfo[]> {
  // One row per permission the user raised.
  const raises = new Map(
    (await exec.select().from(_privilegedPermissionLevels)).map((r) => [
      r.permission,
      r.level,
    ]),
  );
  return declared.map((p) => ({
    id: p.id,
    summary: p.summary,
    declared: typeof p.level === "function" ? "by-scope" : p.level,
    // Where a raise changes nothing (always signed, always noted), none shows.
    raised:
      p.level === "signed" || p.level === "noted"
        ? null
        : (raises.get(p.id) ?? null),
    raisable: isRaisable(p),
    recorded: p.recorded ?? null,
    clickWhileNoPasskey: p.signedFallback === "click-while-no-passkey",
    always: (p.atNextStart?.always ?? null) !== null,
    atNextStart: p.atNextStart !== undefined,
  }));
}
