import type {
  AuthProviderDescriptor,
  GetAccessTokenArgs,
  TokenFailure,
} from "@plugins/auth/core";

/**
 * The answer to an OAuth token asked for without scopes, or null when the
 * request is fine. A consumer names its feature's scopes, else nothing could
 * say what the token is for (the health report, a checkout's narrowing). A
 * provider with no scopes of its own (Notion) and a static credential have
 * none to name.
 */
export function scopelessRequest(
  descriptor: Pick<AuthProviderDescriptor, "name" | "kind" | "oauth">,
  args: Pick<GetAccessTokenArgs, "scopes">,
): TokenFailure | null {
  if ((args.scopes ?? []).length > 0) return null;
  if (descriptor.kind !== "oauth2") return null;
  if ((descriptor.oauth?.defaultScopes ?? []).length === 0) return null;
  return {
    ok: false,
    message: `A ${descriptor.name} token was asked for without scopes: ask with the feature's permission (defineOAuthPermission in auth/core).`,
  };
}
