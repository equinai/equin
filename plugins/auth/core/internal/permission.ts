declare const defined: unique symbol;

/**
 * What the user sees while a connected account does not grant a permission.
 * There is no third, silent choice: every permission is in the health report.
 * - `attention` — the health dot turns orange until it is granted;
 * - `info` — a quiet grey line that leaves the dot green, for a feature most users never turn on.
 */
export type WhenMissing = "attention" | "info";

/**
 * One feature's need for OAuth scopes. The only way to read whether they are
 * granted (`useScopeAccess`), to offer the grant (`GrantAccessButton`) and to
 * get a token carrying them (`getTokenFromCentral`): none takes bare scopes.
 * Made by {@link defineOAuthPermission} alone, and contributed as
 * `Auth.Permission` by the plugin that defines it (check
 * `auth:permissions-contributed`), which is what puts it in the Accounts pane
 * and the health report.
 */
export interface OAuthPermission<Scope extends string = string> {
  /** Type only: an object literal is not a permission. */
  readonly [defined]: true;
  readonly providerId: string;
  readonly scopes: readonly Scope[];
  /** The feature, in words ("Contact photos as sender pictures in Mail"): what a missing grant is named by. */
  readonly feature: string;
  readonly whenMissing: WhenMissing;
}

export function defineOAuthPermission<const Scope extends string>(p: {
  providerId: string;
  scopes: readonly Scope[];
  feature: string;
  whenMissing: WhenMissing;
}): OAuthPermission<Scope> {
  if (p.scopes.length === 0)
    throw new Error(`The permission "${p.feature}" names no scope`);
  return p as OAuthPermission<Scope>;
}
