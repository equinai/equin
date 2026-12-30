import { z } from "zod";
import {
  defineAuthProvider,
  AuthCredentialsMissingError,
  type AuthIdentity,
  type AuthProviderDescriptor,
} from "@plugins/auth/core";
import { readSecretConfig } from "@plugins/fields/plugins/secret/plugins/config/central";
import {
  googleAuthConfig,
  GOOGLE_APIS,
  GOOGLE_DEFAULT_SCOPES,
} from "../../shared";

/** OpenID Connect's userinfo answer: the claims the descriptor reads. */
const GoogleUserInfo = z.object({
  sub: z.string(),
  email: z.string().optional(),
  name: z.string().optional(),
  picture: z.string().optional(),
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Google expires every refresh token of an app whose consent screen is in
 * "Testing" 7 days after the grant, answering `invalid_grant`. A refusal in
 * the days right after that mark is almost always it — and the repair is
 * publishing the app, not reconnecting (which buys another 7 days). Later,
 * the grant was more likely revoked, so no claim is made.
 */
export function diagnoseGoogleRefreshFailure(failure: {
  responseText: string;
  grantAgeMs: number;
}): string | undefined {
  if (!failure.responseText.includes("invalid_grant")) return undefined;
  if (failure.grantAgeMs < 7 * DAY_MS - 60 * 60 * 1000) return undefined;
  if (failure.grantAgeMs > 9 * DAY_MS) return undefined;
  return (
    "Google refused the refresh 7 days after access was granted — your OAuth " +
    'app is probably in "Testing" mode, whose tokens expire after 7 days. ' +
    "Publish it (Google Auth Platform → Audience → Publish app) to keep the " +
    "connection, then reconnect once."
  );
}

function parseGoogleIdentity(body: unknown): AuthIdentity {
  const info = GoogleUserInfo.parse(body);
  return {
    accountId: info.sub,
    email: info.email,
    displayName: info.name,
    avatarUrl: info.picture,
  };
}

const GOOGLE = "https://www.googleapis.com/auth/";

/**
 * What an agent's worktree gets for each Google scope it asks for: its
 * read-only form, or nothing (`null`: no read-only form). A scope not named
 * here is refused. Mail's full-access scopes read the mailbox through
 * `gmail.readonly`; Drive (`drive.file` — the backup's own files), Pub/Sub
 * (subscriptions in the user's Cloud project), Calendar
 * (`calendar.events.owned` — the events equin creates) and the narrower Gmail
 * write scopes have no read-only form.
 */
const GOOGLE_READ_ONLY_OF: Readonly<Record<string, string | null>> = {
  openid: "openid",
  email: `${GOOGLE}userinfo.email`,
  profile: `${GOOGLE}userinfo.profile`,
  [`${GOOGLE}userinfo.email`]: `${GOOGLE}userinfo.email`,
  [`${GOOGLE}userinfo.profile`]: `${GOOGLE}userinfo.profile`,
  "https://mail.google.com/": `${GOOGLE}gmail.readonly`,
  [`${GOOGLE}gmail.modify`]: `${GOOGLE}gmail.readonly`,
  [`${GOOGLE}gmail.readonly`]: `${GOOGLE}gmail.readonly`,
  [`${GOOGLE}gmail.metadata`]: `${GOOGLE}gmail.metadata`,
  [`${GOOGLE}gmail.labels`]: null,
  [`${GOOGLE}gmail.compose`]: null,
  [`${GOOGLE}gmail.send`]: null,
  [`${GOOGLE}gmail.insert`]: null,
  // Mail's sender pictures: already read-only.
  [`${GOOGLE}contacts.readonly`]: `${GOOGLE}contacts.readonly`,
  [`${GOOGLE}contacts.other.readonly`]: `${GOOGLE}contacts.other.readonly`,
  // Cloud spend from the billing export: already read-only.
  [`${GOOGLE}bigquery.readonly`]: `${GOOGLE}bigquery.readonly`,
  [`${GOOGLE}drive.file`]: null,
  [`${GOOGLE}pubsub`]: null,
  [`${GOOGLE}calendar.events.owned`]: null,
};

export const googleDescriptor: AuthProviderDescriptor = defineAuthProvider({
  id: "google",
  name: "Google",
  externalService: "google-apis",
  kind: "oauth2",
  checkoutAccess: { kind: "read-only-scopes", readOnlyOf: GOOGLE_READ_ONLY_OF },
  oauth: {
    service: GOOGLE_APIS,
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    defaultScopes: [...GOOGLE_DEFAULT_SCOPES],
    pkce: true,
    buildAuthorizeParams: () => ({
      // Required for refresh tokens. `prompt=consent` forces issuance even on
      // re-authorization, otherwise Google returns no refresh token after the
      // first grant.
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
    }),
    identity: {
      url: "https://openidconnect.googleapis.com/v1/userinfo",
      parse: parseGoogleIdentity,
    },
    diagnoseRefreshFailure: diagnoseGoogleRefreshFailure,
    resolveCredentials: async (env) => {
      const idFromEnv = env.get("AUTH_GOOGLE_CLIENT_ID");
      const secretFromEnv = env.get("AUTH_GOOGLE_CLIENT_SECRET");
      if (idFromEnv) {
        return { clientId: idFromEnv, clientSecret: secretFromEnv };
      }
      const cfg = await readSecretConfig(googleAuthConfig);
      // Google requires both; either missing means we can't complete the OAuth
      // flow, so treat the provider as unconfigured.
      // readSecretConfig returns "" for unset secrets, so a falsy value means unconfigured
      if (!cfg.clientId || !cfg.clientSecret) {
        throw new AuthCredentialsMissingError("google");
      }
      return { clientId: cfg.clientId, clientSecret: cfg.clientSecret };
    },
  },
});
