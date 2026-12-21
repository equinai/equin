import type {
  AuthProviderDescriptor,
  CheckoutAccess,
  ParsedTokenResponse,
  TokenResponse,
} from "@plugins/auth/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import { createInflight } from "@plugins/packages/plugins/inflight/core";

/**
 * Who a token request is for: main (the user's own app — central's in-process
 * callers count as main) gets the account's own token; any other checkout what
 * the provider's `checkoutAccess` allows.
 */
export type TokenAudience =
  { kind: "main" } | { kind: "checkout"; caller: string | undefined };

/** The audience a request's caller claim names. Fail closed: only main's exact name is main. */
export function audienceOf(caller: string | undefined): TokenAudience {
  return caller === MAIN_WORKTREE_NAME
    ? { kind: "main" }
    : { kind: "checkout", caller };
}

const OPT_IN_NOTE =
  "An agent worktree only reads the user's real accounts. A write goes live only when the token request names it (GetAccessTokenArgs.write) while the user's window for this checkout and account is open — an agent asks with request_permission (permission account.write, scope { provider }) (see auth's CLAUDE.md, Checkout access).";

function callerName(audience: { caller: string | undefined }): string {
  return audience.caller === undefined
    ? "a caller that named no namespace"
    : `"${audience.caller}"`;
}

/** The refusal a non-main checkout gets, naming the provider, why, and the coming opt-in. */
export function checkoutRefusal(
  descriptor: AuthProviderDescriptor,
  audience: { caller: string | undefined },
  why: string,
): TokenResponse {
  return {
    ok: false,
    code: "checkout-refused",
    message: `${descriptor.name}: ${callerName(audience)} is not main, and only main is handed this account — ${why}. ${OPT_IN_NOTE}`,
  };
}

/**
 * What a non-main checkout's request for `requested` scopes becomes under a
 * provider's `read-only-scopes` access: the read-only scopes to narrow the
 * token to, or why it is refused (a scope with no read-only form, or one the
 * provider's map does not name — fail closed).
 */
export function narrowedScopes(
  access: Extract<CheckoutAccess, { kind: "read-only-scopes" }>,
  requested: readonly string[],
): { kind: "narrowed"; scopes: string[] } | { kind: "refused"; why: string } {
  const out = new Set<string>();
  for (const scope of requested) {
    const readOnly = access.readOnlyOf[scope];
    if (readOnly === undefined)
      return {
        kind: "refused",
        why: `${scope} is not a scope its checkout access names (read-only forms), so it is refused`,
      };
    if (readOnly === null)
      return {
        kind: "refused",
        why: `${scope} has no read-only form, and it can change your data`,
      };
    out.add(readOnly);
  }
  return { kind: "narrowed", scopes: [...out] };
}

/**
 * The narrowed scopes the grant does not hold LITERALLY. A provider narrows a
 * refresh only to scopes it granted as such: Google answers `invalid_scope` to
 * `gmail.readonly` on a grant of `https://mail.google.com/`, though the broad
 * scope covers it. Measured on the user's account, 2026-12-03.
 */
export function ungrantedNarrowScopes(
  narrowed: readonly string[],
  granted: readonly string[] | undefined,
): string[] {
  const held = new Set(granted ?? []);
  return narrowed.filter((s) => !held.has(s));
}

/**
 * Check what the provider minted against what was asked: every scope it reports
 * must be one of `narrowed`. A provider that reports none, or one more, is not
 * trusted to have narrowed the token — refused, never handed out.
 */
export function verifyNarrowed(
  narrowed: readonly string[],
  minted: ParsedTokenResponse,
): { ok: true } | { ok: false; why: string } {
  if (!minted.scopes)
    return {
      ok: false,
      why: "the provider did not report the narrowed token's scopes, so it cannot be shown read-only",
    };
  const allowed = new Set(narrowed);
  const extra = minted.scopes.filter((s) => !allowed.has(s));
  if (extra.length > 0)
    return {
      ok: false,
      why: `the provider minted the narrowed token with more than was asked (${extra.join(", ")})`,
    };
  return { ok: true };
}

interface NarrowedToken {
  accessToken: string;
  expiresAt: number;
  scopes: string[];
}

const REFRESH_LEAD_MS = 60_000;

// Narrowed tokens live here only — never in the token store, whose account
// keeps the grant's own token and scopes (writing a narrowed one there would
// hand main a read-only token and read as lost scopes). Keyed by the grant
// (connectedAt), so a reconnect starts over.
const narrowedCache = new Map<string, NarrowedToken>();
const inFlightNarrowed = createInflight("auth-narrowed-token");

/**
 * A token narrowed to `scopes`: the cached one while it is fresh (and not the
 * one the caller says was refused), else one narrowed refresh — shared by
 * concurrent callers — checked by {@link verifyNarrowed} before it is kept.
 * Throws the refresh's own error; the caller maps it.
 */
export async function narrowedToken(args: {
  grantKey: string;
  scopes: readonly string[];
  refused: string | undefined;
  now: () => number;
  refresh: (scopes: readonly string[]) => Promise<ParsedTokenResponse>;
}): Promise<{ ok: true; token: NarrowedToken } | { ok: false; why: string }> {
  const key = `${args.grantKey}::${[...args.scopes].sort().join(" ")}`;
  const cached = narrowedCache.get(key);
  if (
    cached &&
    cached.accessToken !== args.refused &&
    cached.expiresAt > args.now() + REFRESH_LEAD_MS
  )
    return { ok: true, token: cached };
  return inFlightNarrowed.run(key, async () => {
    const minted = await args.refresh(args.scopes);
    const verdict = verifyNarrowed(args.scopes, minted);
    if (!verdict.ok) return verdict;
    const token: NarrowedToken = {
      accessToken: minted.accessToken,
      expiresAt: minted.expiresAt,
      scopes: minted.scopes ?? [],
    };
    narrowedCache.set(key, token);
    return { ok: true as const, token };
  });
}

/**
 * The read-only forms of `scopes` a provider narrows a non-main checkout's
 * token to — what a connect asks for besides, so the grant holds them literally.
 */
export function readOnlyForms(
  descriptor: AuthProviderDescriptor,
  scopes: readonly string[],
): string[] {
  const access = descriptor.checkoutAccess;
  if (access.kind !== "read-only-scopes") return [];
  const out: string[] = [];
  for (const scope of scopes) {
    const readOnly = access.readOnlyOf[scope];
    if (typeof readOnly === "string") out.push(readOnly);
  }
  return out;
}

/**
 * The read-only scopes a non-main checkout would be narrowed to from what this
 * grant holds, that the grant does not hold literally — what a Reconnect adds.
 */
export function ungrantedCheckoutScopes(
  descriptor: AuthProviderDescriptor,
  granted: readonly string[] | undefined,
): string[] {
  return [
    ...new Set(
      ungrantedNarrowScopes(readOnlyForms(descriptor, granted ?? []), granted),
    ),
  ];
}

/** Test support: forget every narrowed token. */
export function clearNarrowedTokens(): void {
  narrowedCache.clear();
}
