import { defineExternalService } from "@plugins/integrations/plugins/billing/server";

/**
 * Cloudflare's v4 API, called by this plugin's client with the token of
 * Settings → Accounts (auth/cloudflare, whose central key check reaches the
 * same host).
 */
export const cloudflareService = defineExternalService({
  id: "cloudflare",
  provider: "cloudflare",
  account: "account",
  hosts: ["api.cloudflare.com"],
  consoleUrl: "https://dash.cloudflare.com/?to=/:account/billing",
  cost: {
    free: "Cloudflare's API is free on every plan: equin reads zones and Email Routing and edits Cache Rules and purges by tag, none of which is billed per call (only rate-limited, 1,200 calls per 5 minutes).",
  },
  limits: {
    uncounted:
      "Cloudflare allows 1,200 API requests per five minutes per user (429 past it); equin's zone, Email Routing and cache calls are a handful per deploy, so no meter counts them (a 429 is still recorded by this client).",
  },
});

/**
 * Cloudflare's public DNS-over-HTTPS resolver (1.1.1.1's JSON API), read
 * through this plugin's `resolveMxOverHttps` / `resolveTxtOverHttps` by the
 * code that asks DNS from `server/` or `machine/` (the site mail check's MX
 * and SPF, Mail's BIMI lookups). Public answers about public names; no
 * account.
 */
export const cloudflareDnsService = defineExternalService({
  id: "cloudflare-dns",
  provider: "cloudflare",
  account: "public",
  hosts: ["cloudflare-dns.com"],
  consoleUrl:
    "https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/",
  cost: {
    free: "Cloudflare's public resolver takes no account and costs nothing.",
  },
  limits: {
    none: "The public resolver publishes no per-client limit, and equin asks it a few names per check.",
  },
});
