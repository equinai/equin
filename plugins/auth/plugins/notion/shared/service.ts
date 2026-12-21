import { externalServiceSpec } from "@plugins/integrations/plugins/billing/core";

/**
 * Notion's public API, reached by central's OAuth flow (authorize, token,
 * the signed-in user) with the user's Notion connection. The spec, as data
 * both halves import: the server builds the client from it
 * (`server/internal/service.ts`), and central's descriptor names it as its
 * `oauth.service`, so the sign-in URLs are typed against these hosts.
 */
export const NOTION_API = externalServiceSpec({
  id: "notion",
  provider: "notion",
  account: "workspace",
  hosts: ["api.notion.com"],
  consoleUrl: "https://www.notion.so/my-integrations",
  cost: {
    free: "Notion's API is free on every plan: calls are only rate-limited (about three a second per integration), never billed.",
  },
  limits: {
    uncounted:
      "Notion rate-limits each integration to about three requests a second on average (429 rate_limited past it); its only calls are central's sign-in (authorize, token, the signed-in user, typed against these hosts), which cannot import this client, so no meter counts them.",
  },
});
