import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "@plugins/database/server";
import {
  canonicalJson,
  grantStatement,
  GrantStatementSchema,
  privilegedGrantIdKind,
  type ApproveGrantBody,
  type PrivilegedGrantId,
} from "../../core";
import { audit } from "./audit";
import { currentLevel, lockLevels } from "./levels";
import { closeGrant, mintToken, readGrant, tokenHash } from "./grants";
import type { AnyPermission, GrantRecord } from "./permissions";
import { _privilegedApprovers, _privilegedGrants } from "./tables";
import { verifyAssertion, WebAuthnError } from "./webauthn";

/** How far a statement's issuedAt may sit from the server's clock. */
export const STATEMENT_CLOCK_SKEW_MS = 5 * 60_000;

/** A refusal the user is shown (409 / 400 by the handler), never a crash. */
export class ApprovalRefused extends Error {}

/** What approving needs outside the record. */
export interface ApprovePorts {
  /** The declared permission `id` (the registry's `findPermission`), or null when no plugin of this build declares it. */
  permission(id: string): AnyPermission | null;
  /** Schedule the grant's close at `expiresAt` (the expiry job). */
  scheduleExpiry(grant: GrantRecord, expiresAt: Date): Promise<void>;
  /**
   * Tell the grant's agent it is open (an event turn into the conversation
   * that asked), with its token when its permission mints one — or, for a
   * `once` permission, start the act, whose end is what the agent is told.
   * `not-delivered` when it cannot be reached (its session ended, its task
   * moved on).
   */
  deliver(
    grant: GrantRecord,
    opened: OpenedWindow,
  ): Promise<
    { kind: "delivered" } | { kind: "not-delivered"; message: string }
  >;
  /** Tell the grant's agent the user allowed it for good. Whether it could be told changes nothing: every agent may. */
  deliverAlways(grant: GrantRecord): Promise<void>;
}

/** What the agent is handed when its grant opens: its end, and the bearer token of a permission that mints one. */
export interface OpenedWindow {
  token: string | null;
  expiresAt: Date;
}

/** Parse a statement as sent, and refuse one that is not in its canonical spelling. */
export function parseCanonical(statement: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(statement);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new ApprovalRefused("The statement is not JSON.");
  }
  return parsed;
}

/**
 * Check that `statement` is exactly the one opening `grant` now on `site`:
 * every field the browser filled is the grant's (its permission's signed
 * scope included),
 * its time is now (±5 min), its window the grant's length, and it is spelled
 * canonically.
 */
export function checkGrantStatement(
  grant: GrantRecord,
  statement: string,
  site: { origin: string; rpId: string },
  now: Date,
): Date {
  const parsed = GrantStatementSchema.safeParse(parseCanonical(statement));
  if (!parsed.success)
    throw new ApprovalRefused(
      `The statement is not a ${grant.permission} statement: ${parsed.error.message}`,
    );
  const s = parsed.data;
  if (canonicalJson(s) !== statement)
    throw new ApprovalRefused(
      "The statement is not in its canonical spelling.",
    );
  if (s.kind !== grant.permission)
    throw new ApprovalRefused(
      `The statement opens a ${s.kind} window; this request is for ${grant.permission}.`,
    );
  if (s.origin !== site.origin || s.rpId !== site.rpId)
    throw new ApprovalRefused(
      `Approve from ${site.origin}: this page is ${s.origin}, and main's passkeys live on ${site.rpId}.`,
    );
  const issuedAt = new Date(s.issuedAt);
  if (Math.abs(issuedAt.getTime() - now.getTime()) > STATEMENT_CLOCK_SKEW_MS)
    throw new ApprovalRefused(
      "The statement's time is not now: check this computer's clock.",
    );
  const expected = grantStatement(grant, issuedAt, site);
  if (canonicalJson(expected) !== statement)
    throw new ApprovalRefused(
      "The statement does not match this request (its reason, agent, scope or length changed?).",
    );
  // Never longer than approved from the server's own clock: the browser's
  // `issuedAt` may run up to the skew ahead of it.
  return new Date(
    Math.min(
      new Date(expected.expiresAt).getTime(),
      now.getTime() + grant.minutes * 60_000,
    ),
  );
}

/** How many approver passkeys exist. A click approves only while there are none. */
async function approverCount(exec: DbExecutor): Promise<number> {
  const rows = await exec
    .select({ id: _privilegedApprovers.credentialId })
    .from(_privilegedApprovers)
    .limit(1);
  return rows.length;
}

/**
 * Verify a passkey proof of `statement` by an approver allowed to sign it,
 * and stamp its last use. Throws {@link ApprovalRefused} naming what failed.
 */
export async function verifyApproverProof(
  exec: DbExecutor,
  statement: string,
  proof: {
    credentialId: string;
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
  },
  site: { origin: string; rpId: string },
  roles: readonly ("primary" | "recovery")[],
  now: Date,
): Promise<{ credentialId: string; label: string }> {
  const [approver] = await exec
    .select()
    .from(_privilegedApprovers)
    .where(eq(_privilegedApprovers.credentialId, proof.credentialId))
    .limit(1);
  if (approver === undefined)
    throw new ApprovalRefused("This passkey is not one of main's approvers.");
  if (!roles.includes(approver.role))
    throw new ApprovalRefused(
      `The passkey "${approver.label}" is a ${approver.role} passkey: it cannot sign this.`,
    );
  if (approver.rpId !== site.rpId)
    throw new ApprovalRefused(
      `The passkey "${approver.label}" was made for ${approver.rpId}, not ${site.rpId}.`,
    );
  try {
    await verifyAssertion({
      statement,
      publicKey: approver.publicKey,
      origin: site.origin,
      rpId: site.rpId,
      clientDataJSON: proof.clientDataJSON,
      authenticatorData: proof.authenticatorData,
      signature: proof.signature,
    });
  } catch (err) {
    if (err instanceof WebAuthnError) throw new ApprovalRefused(err.message);
    throw err;
  }
  await exec
    .update(_privilegedApprovers)
    .set({ lastUsedAt: now })
    .where(eq(_privilegedApprovers.credentialId, approver.credentialId));
  return { credentialId: approver.credentialId, label: approver.label };
}

/**
 * Refuse a click on a request whose permission a click no longer approves:
 * the user raised it, or a newer build declares it signed, since it was asked.
 * Holds the levels still, so no raise lands between this and the opening.
 */
async function assertClickStillApproves(
  tx: DbExecutor,
  permission: AnyPermission,
  grant: GrantRecord,
): Promise<void> {
  await lockLevels(tx);
  const level = await currentLevel(tx, permission, permission.scopeOf(grant));
  if (level !== "approved")
    throw new ApprovalRefused(
      `${grant.permission} is no longer approved by a click, and this request was asked when it was. Deny it; the agent can ask again.`,
    );
}

export type ApproveOutcome =
  | { kind: "opened"; expiresAt: string }
  | { kind: "always" }
  | { kind: "not-delivered"; message: string };

/**
 * The user's Approve: check the statement and its proof, open the grant (a
 * token-carrying permission's token: only its hash is stored), and tell the
 * agent. A grant the agent cannot be told of is closed again at once. "Always
 * allow" hands the scope to every agent (the permission's `always.allow`), then
 * closes the grant, answered: nothing of its own is left to hold.
 */
export async function approveGrant(
  exec: DbExecutor,
  grantId: string,
  body: ApproveGrantBody,
  site: { origin: string; rpId: string },
  now: Date,
  ports: ApprovePorts,
): Promise<ApproveOutcome> {
  const grant = await readGrant(exec, grantId);
  if (grant === null) throw new ApprovalRefused(`No request ${grantId}.`);
  if (grant.state !== "requested")
    throw new ApprovalRefused(`This request is already ${grant.state}.`);
  const permission = ports.permission(grant.permission);
  if (permission === null)
    throw new ApprovalRefused(
      `No plugin of this build declares the permission ${grant.permission}: nothing would enforce what this approves. Deny it.`,
    );
  // Checked at both levels: it fixes the end, and binds the click to the
  // reason, scope and length the user was shown.
  const expiresAt = checkGrantStatement(grant, body.statement, site, now);
  let approver: { credentialId: string; label: string } | null = null;
  if (grant.level === "approved") {
    // The user's click is the approval, while the permission is still one a
    // click approves (checked as it opens, below).
    if (body.proof.kind !== "click")
      throw new ApprovalRefused(
        `To ${grant.subject} is approved by a click, not a passkey.`,
      );
  } else if (body.proof.kind === "passkey") {
    approver = await verifyApproverProof(
      exec,
      body.statement,
      body.proof,
      site,
      ["primary"],
      now,
    );
  } else if (permission.signedFallback !== "click-while-no-passkey") {
    // A signed permission opens with a signature: whoever enforces it
    // elsewhere (a box, central's question to main) relies on one. A click
    // signs nothing.
    throw new ApprovalRefused(
      `To ${grant.subject} opens only with a passkey's signature (Touch ID or the Mac password).`,
    );
  } else if ((await approverCount(exec)) > 0) {
    throw new ApprovalRefused(
      "Main has an approver passkey: approve with it, not a click.",
    );
  }
  const forGood = body.proof.kind === "click" && body.proof.always === true;
  const always = permission.atNextStart?.always ?? null;
  if (forGood && (grant.level !== "approved" || always === null))
    throw new ApprovalRefused(
      `To ${grant.subject} cannot be allowed for good: approve it for this once.`,
    );
  const token = permission.credential === "token" ? mintToken() : null;
  const opened = await exec.transaction(async (tx) => {
    if (grant.level === "approved")
      await assertClickStillApproves(tx, permission, grant);
    const [row] = await tx
      .update(_privilegedGrants)
      .set({
        state: "open",
        decidedAt: now,
        expiresAt,
        approval: body.proof.kind,
        approverCredentialId: approver?.credentialId ?? null,
        statement: body.statement,
        tokenSha256: token === null ? null : tokenHash(token),
        // A grant that hands no token keeps the assertion as signed: what a
        // verifier elsewhere checks (box-access's window-gate), and the record
        // of the signature.
        assertion:
          token === null && body.proof.kind === "passkey"
            ? JSON.stringify({
                credentialId: body.proof.credentialId,
                clientDataJSON: body.proof.clientDataJSON,
                authenticatorData: body.proof.authenticatorData,
                signature: body.proof.signature,
              })
            : null,
      })
      .where(
        and(
          eq(_privilegedGrants.id, privilegedGrantIdKind.key(grantId)),
          eq(_privilegedGrants.state, "requested"),
          // The level its proof was judged at.
          eq(_privilegedGrants.level, grant.level),
        ),
      )
      .returning();
    return row;
  });
  if (opened === undefined)
    throw new ApprovalRefused(
      "This request was answered, or raised to Touch ID, meanwhile.",
    );
  const scope = permission.scopeOf(opened);
  const approved = (detail: string) =>
    audit(exec, "grant.approved", detail, {
      grantId: opened.id as PrivilegedGrantId,
      at: now,
    });
  // Its end is scheduled before anything can fail, so an open grant always
  // has its expiry; what throws below closes it before the error goes on.
  // One act has none: it ends itself, and says so (`OneAct`).
  if (opened.uses === "window") await ports.scheduleExpiry(opened, expiresAt);
  if (forGood && always !== null) {
    try {
      await always.allow(opened, scope);
    } catch (err) {
      await closeGrant(exec, opened.id, "not-delivered", new Date());
      throw err;
    }
    await approved("always allowed, for every agent, by a click");
    const answered = await closeGrant(exec, opened.id, "always", now);
    try {
      await ports.deliverAlways(answered ?? opened);
    } catch (err) {
      // Allowed all the same: say both.
      throw new ApprovalRefused(
        `Every agent may ${opened.subject} from now on, but the one that asked could not be told: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return { kind: "always" };
  }
  await approved(
    approver === null
      ? `approved by a click${grant.level === "signed" ? " (no passkey yet)" : ""} until ${expiresAt.toISOString()}`
      : `approved with the passkey "${approver.label}" until ${expiresAt.toISOString()}`,
  );
  let delivery: Awaited<ReturnType<ApprovePorts["deliver"]>>;
  try {
    // Real before its agent is told: one that cannot be made real closes like
    // one that cannot be delivered, and the user reads why.
    await permission.atNextStart?.open(opened, scope, expiresAt);
    delivery = await ports.deliver(opened, { token, expiresAt });
  } catch (err) {
    await closeGrant(exec, opened.id, "not-delivered", new Date());
    throw err;
  }
  if (delivery.kind === "not-delivered") {
    await closeGrant(exec, opened.id, "not-delivered", new Date());
    return delivery;
  }
  return { kind: "opened", expiresAt: expiresAt.toISOString() };
}

/** The user's Deny. Null when it was not waiting any more. */
export async function denyGrant(
  exec: DbExecutor,
  grantId: string,
  note: string | undefined,
  now: Date,
): Promise<GrantRecord | null> {
  if (!privilegedGrantIdKind.is(grantId)) return null;
  const trimmed = note?.trim();
  const [denied] = await exec
    .update(_privilegedGrants)
    .set({
      state: "denied",
      decidedAt: now,
      denyNote: trimmed === "" ? null : (trimmed ?? null),
    })
    .where(
      and(
        eq(_privilegedGrants.id, privilegedGrantIdKind.key(grantId)),
        eq(_privilegedGrants.state, "requested"),
      ),
    )
    .returning();
  if (denied === undefined) return null;
  await audit(exec, "grant.denied", trimmed ? `denied: ${trimmed}` : "denied", {
    grantId: denied.id as PrivilegedGrantId,
    at: now,
  });
  return denied;
}
