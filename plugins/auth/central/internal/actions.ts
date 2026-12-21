import type { AuthIdentity } from "@plugins/auth/core";
import { getProvider } from "./registry";
import { deleteAccount, setAccount } from "./token-store";
import { invalidateAuthStateCache } from "./auth-state";
import { notifyAuthState } from "./auth-resource";

export async function disconnectAccount(
  providerId: string,
  accountId = "primary",
): Promise<void> {
  await deleteAccount(providerId, accountId);
  // The grant is not revoked at the provider (deferred per plan). A revoke,
  // when added, is data on the descriptor (a URL on its oauth.service's hosts,
  // as `identity` is), never a callback that fetches.
  invalidateAuthStateCache();
  notifyAuthState();
}

export async function setApiKey(
  providerId: string,
  apiKey: string,
): Promise<AuthIdentity> {
  const descriptor = getProvider(providerId);
  if (descriptor.kind !== "apikey" || !descriptor.apiKey) {
    throw new Error(
      `auth: setApiKey called on non-apikey provider "${providerId}"`,
    );
  }
  // A paste carries the stray space or line break around a key: trimmed, so
  // the stored key is the one verified. Any other character outside printable
  // ASCII (a space or line break inside, a zero-width space, a smart quote) is
  // no key's and cannot ride a header — fetch would refuse it, which a verify
  // reads as "could not reach" the provider — so it is refused here, in words.
  const key = apiKey.trim();
  if (/[^\x21-\x7e]/.test(key)) {
    throw new Error(
      "This key has a character inside it no key contains (a space, line break, smart quote or invisible character) — copy it again from the provider and paste it whole.",
    );
  }
  const identity: AuthIdentity = await descriptor.apiKey.verify(key);
  await setAccount(providerId, "primary", {
    kind: "apikey",
    apiKey: key,
    identity,
    connectedAt: Date.now(),
  });
  invalidateAuthStateCache();
  notifyAuthState();
  return identity;
}

/**
 * Trade a username + password for the provider's long-lived token and store
 * ONLY the token, in the same static-credential field an API key uses. The
 * password lives no longer than this call: it is never persisted or logged.
 */
export async function signInWithPassword(
  providerId: string,
  username: string,
  password: string,
): Promise<AuthIdentity> {
  const descriptor = getProvider(providerId);
  if (descriptor.kind !== "password" || !descriptor.password) {
    throw new Error(
      `auth: signInWithPassword called on non-password provider "${providerId}"`,
    );
  }
  const { token, identity } = await descriptor.password.exchange({
    username,
    password,
  });
  await setAccount(providerId, "primary", {
    kind: "password",
    apiKey: token,
    identity,
    connectedAt: Date.now(),
  });
  invalidateAuthStateCache();
  notifyAuthState();
  return identity;
}

export async function emitAuthChanged(): Promise<void> {
  invalidateAuthStateCache();
  notifyAuthState();
}
