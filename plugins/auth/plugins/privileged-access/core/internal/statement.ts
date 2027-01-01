import { z } from "zod";
import { cappedRecord } from "@plugins/packages/plugins/list-bound/core";

/**
 * The statement an approver's passkey signs, and its one byte encoding: RFC
 * 8785 (JCS) narrowed to what a statement holds — ASCII keys sorted, no
 * whitespace, values only objects, arrays, strings, booleans and safe
 * integers (no floats, no null: an absent key instead). The challenge is the
 * raw SHA-256 of those bytes, so the box (D6) can check a signature with
 * openssl from the same bytes. Design:
 * `research/2026-11-27-global-main-write-gate-privileged-access.md`.
 */
export type CanonicalValue =
  | string
  | boolean
  | number
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue };

/** The canonical bytes of `value` (as a string: ASCII keys, UTF-8 when encoded). Throws on what a statement may not hold. */
export function canonicalJson(value: CanonicalValue): string {
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new Error(`canonicalJson: ${value} is not a safe integer`);
    return String(value);
  }
  if (Array.isArray(value))
    return `[${value.map((v: CanonicalValue) => canonicalJson(v)).join(",")}]`;
  const record = value as { readonly [key: string]: CanonicalValue };
  const keys = Object.keys(record).sort();
  for (const key of keys) {
    if (!/^[\x20-\x7e]+$/.test(key))
      throw new Error(`canonicalJson: key ${JSON.stringify(key)} is not ASCII`);
  }
  return `{${keys
    .map((k) => {
      const v = record[k];
      if (v === undefined || v === null)
        throw new Error(`canonicalJson: key ${k} has no value (omit it)`);
      return `${JSON.stringify(k)}:${canonicalJson(v)}`;
    })
    .join(",")}}`;
}

/** `YYYY-MM-DDTHH:MM:SSZ`: the one time spelling a statement holds. */
export function statementTime(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, "Z");
}

// A real instant in its one spelling: `2026-99-99T00:00:00Z` matches the
// pattern but is no date, and would pass every clock check as NaN.
const time = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  .refine((v) => {
    const at = new Date(v);
    return Number.isFinite(at.getTime()) && statementTime(at) === v;
  }, "not a real UTC time");

/** How many keys a permission may sign about its scope (the envelope's `notAfter` is one more). */
export const SIGNED_SCOPE_KEYS_MAX = 16;

/** One signed fact: a string, a whole number or a boolean. Flat on purpose: whoever verifies a statement elsewhere (the box's gate) reads keys, never a tree. */
const signedValue = z.union([z.string(), z.boolean(), z.number().int()]);

/**
 * What a permission signs about its scope: the statement's `scope` without
 * `notAfter` (the envelope adds it). Written on the grant when it is asked, so
 * the browser builds the statement from the row alone.
 */
export const SignedScopeSchema = cappedRecord(signedValue, {
  max: SIGNED_SCOPE_KEYS_MAX,
});
export type SignedScope = z.infer<typeof SignedScopeSchema>;

/**
 * What an approval is good for: `window`, until its end; `once`, one act equin
 * does itself as it is approved (a permission whose lifetime is a `call`).
 */
export const GRANT_USES = ["window", "once"] as const;
export type GrantUses = (typeof GRANT_USES)[number];

/**
 * A grant's statement: the one envelope every permission
 * signs. `kind` is the permission's id; `scope` is the permission's own
 * ({@link SignedScope}) plus `notAfter`. Whoever verifies a permission's
 * statement elsewhere (the box, for `box.window`) reads its scope's keys
 * there: this schema holds only what every permission shares.
 */
export const GrantStatementSchema = z.strictObject({
  v: z.literal(1),
  kind: z.string(),
  uses: z.enum(GRANT_USES),
  grantId: z.string(),
  issuedAt: time,
  expiresAt: time,
  origin: z.string(),
  rpId: z.string(),
  reason: z.string(),
  requestedBy: z.strictObject({
    conversationId: z.string(),
    taskId: z.string(),
  }),
  scope: cappedRecord(signedValue, {
    max: SIGNED_SCOPE_KEYS_MAX + 1,
  }).refine((s) => typeof s.notAfter === "string", {
    message: "a grant's scope holds its notAfter",
  }),
});
export type GrantStatement = z.infer<typeof GrantStatementSchema>;

/**
 * An approvers.change's `grantId`: the nonce the page mints. The box's gate
 * (apps/deploy/box-access) is generated from this same pattern.
 */
export const APPROVERS_CHANGE_NONCE_RE = /^nonce-[0-9a-f]{32}$/;
/**
 * A passkey's credential id or public key in an approvers.change: one
 * base64url token, as the box's approvers file holds it (one word each). The
 * box's gate is generated from this same pattern.
 */
export const PASSKEY_TOKEN_RE = /^[A-Za-z0-9_-]+$/;

const passkeyToken = z.string().regex(PASSKEY_TOKEN_RE, "not base64url");

/**
 * An `approvers.change` statement (`uses: "once"`): add a passkey, remove
 * one, or both. Its `grantId` is a fresh nonce, refused once seen. Main
 * accepts only what every box would apply too (the same patterns).
 */
export const ApproversChangeStatementSchema = z.strictObject({
  v: z.literal(1),
  kind: z.literal("approvers.change"),
  uses: z.literal("once"),
  grantId: z.string().regex(APPROVERS_CHANGE_NONCE_RE, "not nonce-<32 hex>"),
  issuedAt: time,
  expiresAt: time,
  origin: z.string(),
  rpId: z.string(),
  reason: z.string(),
  scope: z
    .strictObject({
      add: z
        .strictObject({
          credentialId: passkeyToken,
          publicKey: passkeyToken,
          role: z.enum(["primary", "recovery"]),
        })
        .optional(),
      remove: passkeyToken.optional(),
    })
    .refine((s) => s.add !== undefined || s.remove !== undefined, {
      message: "an approvers.change adds or removes a passkey",
    }),
});
export type ApproversChangeStatement = z.infer<
  typeof ApproversChangeStatementSchema
>;

/** What a passkey ever signs. */
export type Statement = GrantStatement | ApproversChangeStatement;

/** A grant as its statement reads it (a `privileged_grants` row has these). */
export interface GrantForStatement {
  id: string;
  /** The permission's id: the statement's `kind`. */
  permission: string;
  conversationId: string;
  taskId: string;
  reason: string;
  minutes: number;
  uses: GrantUses;
  signedScope: SignedScope;
}

/**
 * The one statement opening `grant` from `issuedAt` on `site`, for every
 * permission. Pure: the browser builds it to sign, the server rebuilds it to
 * compare. `notAfter` is the envelope's: a permission's scope that names one
 * is refused rather than overwritten.
 */
export function grantStatement(
  grant: GrantForStatement,
  issuedAt: Date,
  site: { origin: string; rpId: string },
): GrantStatement {
  if ("notAfter" in grant.signedScope)
    throw new Error(
      `grantStatement: ${grant.permission}'s signed scope names notAfter, which the statement sets itself`,
    );
  const expiresAt = statementTime(
    new Date(issuedAt.getTime() + grant.minutes * 60_000),
  );
  return {
    v: 1,
    kind: grant.permission,
    uses: grant.uses,
    grantId: grant.id,
    issuedAt: statementTime(issuedAt),
    expiresAt,
    origin: site.origin,
    rpId: site.rpId,
    reason: grant.reason,
    requestedBy: {
      conversationId: grant.conversationId,
      taskId: grant.taskId,
    },
    scope: { ...grant.signedScope, notAfter: expiresAt },
  };
}
