import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { cloudflareDnsService, cloudflareService } from "./internal/service";

export {
  CLOUDFLARE_API_BASE,
  CloudflareApiError,
  CloudflareTokenTooWideError,
  listZones,
  purgeCacheTags,
  readCacheRules,
  readEmailRouting,
  writeCacheRules,
  zoneOfHostname,
  type CloudflareCacheRule,
  type CloudflareCacheRuleInput,
  type CloudflareZone,
} from "./internal/client";
export { resolveMxOverHttps, resolveTxtOverHttps } from "./internal/doh";

export default {
  description:
    "Stateless Cloudflare API client: listZones(token) (the zones a token can read), zoneOfHostname(zones, hostname) (the zone a hostname belongs to) and purgeCacheTags(token, zone, tags) (drop what the edge cached under a Cache-Tag) readEmailRouting(token, zone) (a zone's Email Routing settings, address rules and catch-all), and readCacheRules / writeCacheRules(token, zone, rules) (a zone's Cache Rules, read in order or replaced whole), every answer's v4 envelope zod-parsed and a refusal thrown in Cloudflare's own words, sent through the cloudflare service's client. Takes the token per call. resolveMxOverHttps(domain) / resolveTxtOverHttps(name): DNS asked over HTTPS of Cloudflare's public resolver through the cloudflare-dns service's client (a record's TXT chunks unquoted, none for NXDOMAIN, any other RCODE thrown). Declares Cloudflare's API (cloudflare) and its public DNS-over-HTTPS resolver (cloudflare-dns) in the external-service catalogue, both free.",
  contributions: [
    ExternalService(cloudflareService),
    ExternalService(cloudflareDnsService),
  ],
} satisfies ServerPluginDefinition;
