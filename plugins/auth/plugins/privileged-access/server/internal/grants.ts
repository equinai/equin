import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { DbExecutor } from "@plugins/database/server";
import type { ConversationId } from "@plugins/tasks/plugins/task-ids/core";
import { sha256Hex } from "@plugins/packages/plugins/string-hash/core";
import {
  GRANT_REASON_MAX,
  privilegedGrantIdKind,
  type GrantCloseReason,
  type GrantScope,
  type PrivilegedGrantId,
} from "../../core";
import { audit } from "./audit";
import { currentLevel, lockLevels } from "./levels";
import {
  type AnyPermission,
  type GrantRecord,
  type PermissionAsker,
} from "./permissions";
import { _privilegedGrants } from "./tables";
import { grantClosed } from "./tables-events";

/** The window token's stored form: its sha256, hex. */
export const tokenHash = (token: string): string => sha256Hex(token);

/** A fresh window token: 32 random bytes, hex. Shown once, in the event turn. */
export function mintToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function readGrant(
  exec: DbExecutor,
  id: string,
): Promise<GrantRecord | null> {
  if (!privilegedGrantIdKind.is(id)) return null;
  const [row] = await exec
    .select()
    .from(_privilegedGrants)
    .where(eq(_privilegedGrants.id, privilegedGrantIdKind.key(id)))
    .limit(1);
  return row ?? null;
}

export type RequestOutcome =
  | { kind: "requested"; grant: GrantRecord }
  | { kind: "already"; grant: GrantRecord }
  | { kind: "refused"; message: string };

/** `value` with every object's keys sorted, as JSON: two scopes are the same scope iff these are equal (jsonb keeps no key order). */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(record[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** How the agent hands a grant of `permission` back, as it types it. */
export function releaseCall(permission: string): string {
  return `release_permission({ permission: "${permission}" })`;
}

/** The waiting or open grant `conversationId` holds for `permission`, if any (at most one: a partial unique index holds it). */
export async function readLiveGrant(
  exec: DbExecutor,
  conversationId: ConversationId,
  permission: string,
): Promise<GrantRecord | null> {
  const [live] = await exec
    .select()
    .from(_privilegedGrants)
    .where(
      and(
        eq(_privilegedGrants.conversationId, conversationId),
        eq(_privilegedGrants.permission, permission),
        inArray(_privilegedGrants.state, ["requested", "open"]),
      ),
    )
    .limit(1);
  return live ?? null;
}

/** The open grants of `permission` whose scope holds every key of `scope` with that value (at most `limit`). */
export function openGrantsWithScope(
  exec: DbExecutor,
  permission: string,
  scope: GrantScope,
  limit: number,
): Promise<GrantRecord[]> {
  return exec
    .select()
    .from(_privilegedGrants)
    .where(
      and(
        eq(_privilegedGrants.permission, permission),
        eq(_privilegedGrants.state, "open"),
        sql`${_privilegedGrants.scope} @> ${JSON.stringify(scope)}::jsonb`,
      ),
    )
    .orderBy(_privilegedGrants.expiresAt)
    .limit(limit);
}

/** Count one write under an open grant; null when it closed meanwhile. */
export async function countWrite(
  exec: DbExecutor,
  grantId: string,
  at: Date,
): Promise<GrantRecord | null> {
  const [bumped] = await exec
    .update(_privilegedGrants)
    .set({ writes: sql`${_privilegedGrants.writes} + 1`, lastWriteAt: at })
    .where(
      and(
        eq(_privilegedGrants.id, privilegedGrantIdKind.key(grantId)),
        eq(_privilegedGrants.state, "open"),
      ),
    )
    .returning();
  return bumped ?? null;
}

/** The grant whose bearer token is `token` (a `credential: "token"` permission), whatever its state. */
export async function findGrantByToken(
  exec: DbExecutor,
  token: string,
): Promise<GrantRecord | null> {
  const [grant] = await exec
    .select()
    .from(_privilegedGrants)
    .where(eq(_privilegedGrants.tokenSha256, tokenHash(token)))
    .limit(1);
  return grant ?? null;
}

/**
 * `request_permission`: one grant per conversation and permission at a time —
 * a request while one is waiting or open answers that one when it asks for
 * the same scope, and is otherwise refused, naming the one to hand back
 * first. `scope` is the permission's stored scope (already resolved from what
 * the agent passed); it is validated here, whoever calls.
 */
export async function requestGrant(
  exec: DbExecutor,
  args: GrantRequest,
): Promise<RequestOutcome> {
  return exec.transaction(async (tx) => {
    await lockLevels(tx);
    return requestLocked(tx, args);
  });
}

/** What is asked for, by whom, why and for how long. */
interface GrantRequest {
  permission: AnyPermission;
  scope: GrantScope;
  asker: Pick<PermissionAsker, "conversationId" | "taskId">;
  reason: string;
  minutes: number | undefined;
  now: Date;
}

async function requestLocked(
  exec: DbExecutor,
  args: GrantRequest,
): Promise<RequestOutcome> {
  const { permission, asker } = args;
  const parsed = permission.scope.safeParse(args.scope);
  if (!parsed.success)
    return {
      kind: "refused",
      message: `that is not a ${permission.id} scope: ${parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ` : "") + i.message).join("; ")}`,
    };
  const scope = parsed.data as GrantScope;
  const level = await currentLevel(exec, permission, scope);
  if (level === "noted") {
    if (permission.noteWith === undefined)
      throw new Error(`${permission.id} is noted but declares no noteWith`);
    return {
      kind: "refused",
      message: `${permission.id} is noted: nobody is asked. State your reason and proceed: ${permission.noteWith(scope)}`,
    };
  }
  if (permission.signedScope === undefined)
    throw new Error(`${permission.id} is ${level} but declares no signedScope`);
  const signedScope = permission.signedScope(scope, asker);
  if ("notAfter" in signedScope)
    throw new Error(
      `${permission.id}'s signedScope names notAfter, which the statement sets itself`,
    );
  const lifetime = permission.lifetime;
  if (lifetime.kind !== "window" && lifetime.kind !== "once")
    return {
      kind: "refused",
      message: `${permission.id} lasts for a ${lifetime.kind}, which cannot be granted yet: only a window of minutes or one act can.`,
    };
  const reason = args.reason.trim();
  if (reason === "")
    return {
      kind: "refused",
      message: "Say why you need it: reason is empty.",
    };
  if (reason.length > GRANT_REASON_MAX)
    return {
      kind: "refused",
      message: `The reason is ${reason.length} characters; the user reads it as one line before approving, so say what will change in at most ${GRANT_REASON_MAX} (the steps and the detail go in the conversation).`,
    };
  const minutes = args.minutes ?? lifetime.defaultMinutes;
  if (
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > lifetime.maxMinutes
  )
    return {
      kind: "refused",
      message: `minutes must be a whole number from 1 to ${lifetime.maxMinutes} (default ${lifetime.defaultMinutes}).`,
    };
  const live = await readLiveGrant(exec, asker.conversationId, permission.id);
  if (live !== null) {
    // The same request is one that would sign the same thing: what the
    // scope holds beside it (a server's display name, which may have been
    // renamed since) does not make it another.
    if (stableJson(live.signedScope) !== stableJson(signedScope))
      return {
        kind: "refused",
        message: `you already hold ${live.id} (${live.subject}, ${live.state}). Hand it back with ${releaseCall(permission.id)} first.`,
      };
    return { kind: "already", grant: live };
  }
  const [grant] = await exec
    .insert(_privilegedGrants)
    .values({
      id: privilegedGrantIdKind.mint(),
      permission: permission.id,
      scope,
      level,
      title: permission.title(scope),
      subject: permission.subject(scope),
      signedScope,
      uses: lifetime.kind,
      verbatim: permission.verbatim?.(scope) ?? null,
      conversationId: asker.conversationId,
      taskId: asker.taskId,
      reason,
      minutes,
      state: "requested",
      requestedAt: args.now,
      writes: 0,
    })
    .returning();
  if (grant === undefined)
    throw new Error("privileged_grants insert returned no row");
  await audit(
    exec,
    "grant.requested",
    `${asker.conversationId} asked to ${grant.subject} for ${minutes} min: ${reason}`,
    { grantId: grant.id as PrivilegedGrantId, at: args.now },
  );
  return { kind: "requested", grant };
}

/**
 * Tell every consumer a grant closed (the box ends a box window too), in the
 * closing transaction. It had been open iff it was ever decided: approving
 * stamps `decidedAt`, and a decided grant still live can only be open.
 */
async function emitClosed(
  exec: DbExecutor,
  closed: GrantRecord,
  reason: GrantCloseReason,
): Promise<void> {
  await grantClosed.emit(
    {
      grantId: closed.id,
      permission: closed.permission,
      reason,
      wasOpen: closed.decidedAt !== null,
    },
    { tx: exec },
  );
}

/**
 * Close every waiting or open grant of `conversationId` (a hand-back, the
 * session's end). A waiting one closes too: nobody is left to use it. Not an
 * open `once` grant: its act is already running, and its end closes it.
 */
export async function closeConversationGrants(
  exec: DbExecutor,
  conversationId: ConversationId,
  reason: GrantCloseReason,
  now: Date,
  /** Only grants of this permission (a hand-back); every permission's when absent (the session's end). */
  permission?: string,
): Promise<GrantRecord[]> {
  const live = await exec
    .select({ id: _privilegedGrants.id, state: _privilegedGrants.state })
    .from(_privilegedGrants)
    .where(
      and(
        eq(_privilegedGrants.conversationId, conversationId),
        permission === undefined
          ? undefined
          : eq(_privilegedGrants.permission, permission),
        or(
          eq(_privilegedGrants.state, "requested"),
          and(
            eq(_privilegedGrants.state, "open"),
            eq(_privilegedGrants.uses, "window"),
          ),
        ),
      ),
    );
  const closed: GrantRecord[] = [];
  for (const g of live) {
    const one = await closeGrant(exec, g.id, reason, now);
    if (one !== null) closed.push(one);
  }
  return closed;
}

/** Close one grant if it is still waiting or open; null when it was not. */
export async function closeGrant(
  exec: DbExecutor,
  id: string,
  reason: GrantCloseReason,
  now: Date,
  /** What came of a `once` grant. */
  result: string | null = null,
): Promise<GrantRecord | null> {
  if (!privilegedGrantIdKind.is(id)) return null;
  const [closed] = await exec
    .update(_privilegedGrants)
    .set({ state: "closed", closeReason: reason, closedAt: now, result })
    .where(
      and(
        eq(_privilegedGrants.id, privilegedGrantIdKind.key(id)),
        inArray(_privilegedGrants.state, ["requested", "open"]),
      ),
    )
    .returning();
  if (closed === undefined) return null;
  await audit(exec, "grant.closed", `closed: ${reason}`, {
    grantId: closed.id as PrivilegedGrantId,
    at: now,
  });
  await emitClosed(exec, closed, reason);
  return closed;
}
