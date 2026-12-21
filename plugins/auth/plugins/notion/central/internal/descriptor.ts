import { z } from "zod";
import {
  defineAuthProvider,
  AuthCredentialsMissingError,
  type AuthIdentity,
  type AuthProviderDescriptor,
} from "@plugins/auth/core";
import { readSecretConfig } from "@plugins/fields/plugins/secret/plugins/config/central";
import { NOTION_API, notionAuthConfig } from "../../shared";

/** Notion's GET /v1/users/me for an OAuth token: the bot user, owned by the person who connected. */
const NotionMe = z.object({
  bot: z
    .object({
      owner: z
        .object({
          user: z
            .object({
              id: z.string().optional(),
              name: z.string().optional(),
              person: z.object({ email: z.string().optional() }).optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
  id: z.string().optional(),
  name: z.string().optional(),
});

function parseNotionIdentity(body: unknown): AuthIdentity {
  const me = NotionMe.parse(body);
  const owner = me.bot?.owner?.user;
  return {
    accountId: owner?.id ?? me.id ?? "primary",
    email: owner?.person?.email,
    displayName: owner?.name ?? me.name,
  };
}

/**
 * SCAFFOLD: descriptor wires up the standard endpoints but is otherwise
 * untested end-to-end. Surfaces in the Accounts pane so users can see the
 * provider exists; clicking Connect will start the real flow once a Notion
 * integration client is registered.
 */
export const notionDescriptor: AuthProviderDescriptor = defineAuthProvider({
  id: "notion",
  name: "Notion",
  externalService: "notion",
  kind: "oauth2",
  checkoutAccess: {
    kind: "refused",
    why: "a Notion integration token can edit the pages it is shared with, and Notion has no read-only token",
  },
  oauth: {
    service: NOTION_API,
    authorizeUrl: "https://api.notion.com/v1/oauth/authorize",
    tokenUrl: "https://api.notion.com/v1/oauth/token",
    defaultScopes: [],
    pkce: false, // Notion's web integration model uses client_secret, not PKCE.
    buildAuthorizeParams: () => ({
      owner: "user",
    }),
    identity: {
      url: "https://api.notion.com/v1/users/me",
      headers: { "Notion-Version": "2022-06-28" },
      parse: parseNotionIdentity,
    },
    resolveCredentials: async (env) => {
      const idFromEnv = env.get("AUTH_NOTION_CLIENT_ID");
      const secretFromEnv = env.get("AUTH_NOTION_CLIENT_SECRET");
      if (idFromEnv && secretFromEnv) {
        return { clientId: idFromEnv, clientSecret: secretFromEnv };
      }
      const cfg = await readSecretConfig(notionAuthConfig);
      // readSecretConfig returns "" for unset secrets, so a falsy value means unconfigured
      if (!cfg.clientId || !cfg.clientSecret) {
        throw new AuthCredentialsMissingError("notion");
      }
      return { clientId: cfg.clientId, clientSecret: cfg.clientSecret };
    },
  },
});
