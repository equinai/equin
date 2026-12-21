import { getTokenFromCentral } from "@plugins/auth/server";
import { CLOUDFLARE_PROVIDER_ID } from "@plugins/auth/plugins/cloudflare/core";
import {
  CloudflareApiError,
  listZones,
  readEmailRouting,
  resolveMxOverHttps,
  resolveTxtOverHttps,
  zoneOfHostname,
} from "@plugins/integrations/plugins/cloudflare/server";
import {
  judgeMx,
  routeFor,
  spfIncludesCloudflare,
  type EmailRouting,
  type MxRecord,
} from "@plugins/integrations/plugins/cloudflare/core";
import {
  MX_HOSTS_MAX,
  type CloudflareRead,
  type MailRouting,
  type MxRead,
} from "../../core";
import type { SiteMailRoutingPayload } from "./report-kinds";

/** What a routing check reads the world through — real DNS and Cloudflare, or a test's. */
export interface RoutingDeps {
  resolveMx(domain: string): Promise<MxRecord[]>;
  resolveTxt(domain: string): Promise<string[][]>;
  /** The Cloudflare token of Settings → Accounts, or null when none is connected. */
  cloudflareToken(): Promise<string | null>;
  listZones(token: string): Promise<{ id: string; name: string }[]>;
  readEmailRouting(
    token: string,
    zone: { id: string; name: string },
  ): Promise<EmailRouting>;
  now(): Date;
}

export const REAL_ROUTING_DEPS: RoutingDeps = {
  resolveMx: resolveMxOverHttps,
  resolveTxt: resolveTxtOverHttps,
  cloudflareToken: async () => {
    const token = await getTokenFromCentral({
      providerId: CLOUDFLARE_PROVIDER_ID,
    });
    if (token.ok) return token.accessToken;
    if (token.needsConsent) return null;
    throw new Error(`the Cloudflare token could not be read: ${token.message}`);
  },
  listZones,
  readEmailRouting,
  now: () => new Date(),
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function readMx(domain: string, deps: RoutingDeps): Promise<MxRead> {
  try {
    return {
      kind: "read",
      verdict: judgeMx((await deps.resolveMx(domain)).slice(0, MX_HOSTS_MAX)),
    };
  } catch (err) {
    return { kind: "failed", message: errorMessage(err) };
  }
}

async function readSpf(
  domain: string,
  deps: RoutingDeps,
): Promise<boolean | null> {
  try {
    return spfIncludesCloudflare(await deps.resolveTxt(domain));
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    return null;
  }
}

/**
 * What Cloudflare Email Routing does with `contact`. A refusal (a token
 * without `Email Routing Rules · Read` / `Zone Settings · Read`) is a
 * state, in Cloudflare's words — the step shows it as unknown, never green.
 * Anything else that throws (no answer at all) throws: the job retries.
 */
async function readCloudflare(
  domain: string,
  contact: string,
  deps: RoutingDeps,
): Promise<CloudflareRead> {
  const token = await deps.cloudflareToken();
  if (token === null) return { kind: "not-connected" };
  try {
    const zones = await deps.listZones(token);
    const zone = zoneOfHostname(zones, domain);
    if (zone === null)
      return { kind: "no-zone", zones: zones.map((z) => z.name) };
    const routing = await deps.readEmailRouting(token, zone);
    return {
      kind: "read",
      zoneId: zone.id,
      enabled: routing.settings.enabled,
      status: routing.settings.status,
      route: routeFor(contact, routing),
    };
  } catch (err) {
    if (!(err instanceof CloudflareApiError)) throw err;
    return { kind: "refused", message: err.message };
  }
}

/** Check the contact address's domain: its MX, its SPF, its Email Routing rule. */
export async function checkMailRouting(
  contact: string,
  deps: RoutingDeps = REAL_ROUTING_DEPS,
): Promise<MailRouting> {
  const domain = contact.slice(contact.indexOf("@") + 1).toLowerCase();
  const [mx, spf] = await Promise.all([
    readMx(domain, deps),
    readSpf(domain, deps),
  ]);
  // The rule is read even when the MX points elsewhere: the fix is usually
  // both (point the MX here, and make sure a rule takes the address).
  const cloudflare = await readCloudflare(domain, contact, deps);
  return { domain, checkedAt: deps.now().toISOString(), mx, spf, cloudflare };
}

/**
 * The report a routing state files, or null when the mail has somewhere to
 * go (or the facts could not be read — unknown is shown, never reported as
 * broken).
 */
export function routingProblem(
  r: MailRouting,
  contact: string,
): SiteMailRoutingPayload | null {
  const base = { domain: r.domain, contact };
  if (r.mx.kind === "read") {
    const v = r.mx.verdict;
    if (v.kind === "none")
      return {
        ...base,
        problem: "mx-none",
        detail: `${r.domain} has no MX record`,
      };
    if (v.kind === "elsewhere")
      return {
        ...base,
        problem: "mx-elsewhere",
        detail: `${r.domain}'s MX points at ${v.others.join(", ")}, not Cloudflare Email Routing`,
      };
  }
  if (r.cloudflare.kind !== "read") return null;
  const route = r.cloudflare.route;
  if (route.kind === "nowhere")
    return route.why === "routing-disabled"
      ? {
          ...base,
          problem: "routing-disabled",
          detail: `Cloudflare Email Routing is off for ${r.domain}`,
        }
      : {
          ...base,
          problem: "no-rule",
          detail: `Cloudflare Email Routing has no rule for ${contact} and its catch-all is Disabled`,
        };
  if (route.kind === "dropped")
    return {
      ...base,
      problem: "dropped",
      detail: `Cloudflare Email Routing drops mail to ${contact}`,
    };
  return null;
}
