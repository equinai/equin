/**
 * The Cloudflare half of a `cloudflare` edge's document cache. Converge's
 * site block tells Cloudflare to keep the HTML ({@link edgeDocumentCacheTag});
 * this keeps the zone's one Cache Rule that lets it ({@link EDGE_CACHE_RULE}),
 * and drops the HTML again after every activation, so a visitor never reads
 * the previous release's pages once a ship is done.
 *
 * Resolved BEFORE any host mutation by both verbs — converge (which turns the
 * cache on) and ship (which must purge it) — so a missing or under-permitted
 * token is a refusal naming the exact fix, never a site caching HTML that no
 * deploy can purge, nor one whose zone would not cache it.
 */
import { getToken } from "@plugins/auth/core";
import {
  CLOUDFLARE_PROVIDER_ID,
  CLOUDFLARE_TOKEN_PERMISSIONS,
} from "@plugins/auth/plugins/cloudflare/core";
import { callEndpoint } from "@plugins/infra/plugins/endpoints/server";
import {
  CloudflareApiError,
  CloudflareTokenTooWideError,
  listZones,
  purgeCacheTags,
  zoneOfHostname,
  readCacheRules,
  writeCacheRules,
  type CloudflareZone,
} from "@plugins/integrations/plugins/cloudflare/server";
import { unreachableFailureIn } from "@plugins/packages/plugins/unreachable/core";
import {
  describeCacheRule,
  EDGE_CACHE_RULE,
  planCacheRules,
} from "./edge-rule";
import {
  EDGE_DOCUMENT_MAX_AGE_SEC,
  edgeDocumentCacheTag,
} from "./converge-script";
import type { DeployRemedy } from "@plugins/apps/plugins/deploy/plugins/deployments/core";
import {
  deployNamespace,
  refuse,
  toBackend,
  type DeployTarget,
} from "./target";

/** What a deployment's edge purge acts on: its token, zones and tag. */
export interface EdgePurge {
  readonly zones: readonly CloudflareZone[];
  readonly tag: string;
  /** Drop every edge-cached document of this deployment, in every zone. */
  purge(): Promise<void>;
}

/**
 * A tag no response is ever cached under: purging it drops nothing, so it
 * proves the token may purge a zone before the host is touched.
 */
const PROBE_TAG = "equin-purge-probe";

/** Every Cloudflare refusal's fix: the Cloudflare account in Settings. */
const CONNECT_CLOUDFLARE: DeployRemedy = {
  kind: "account",
  accountId: CLOUDFLARE_PROVIDER_ID,
};

const SET_UP =
  `Connect Cloudflare in Settings → Accounts → Cloudflare: a Custom Token with ` +
  `${CLOUDFLARE_TOKEN_PERMISSIONS.join(" and ")} on the site's zone.`;

/**
 * The exact dashboard steps to give the existing token the Cache Rules
 * permission. Editing a token's permissions keeps its value, so nothing in
 * equin changes: the next deploy just succeeds.
 */
const ADD_CACHE_RULES_EDIT =
  `In Cloudflare: My Profile → API Tokens → the token equin uses → ⋯ → Edit → Permissions → ` +
  `+ Add more → Zone · Cache Rules · Edit → Continue to summary → Update token. ` +
  `The token's value does not change, so equin needs nothing new: deploy again.`;

/**
 * Make each zone's Cache Rules exactly {@link EDGE_CACHE_RULE}: read them,
 * write only when absent, drifted or hand-made, and refuse — naming the fix —
 * when the token may not, or when the zone holds a rule nobody here declared.
 */
async function ensureEdgeCacheRule(
  token: string,
  zone: CloudflareZone,
): Promise<void> {
  // Only a refusal of the token (401 / 403) is a missing permission; any
  // other answer is thrown in Cloudflare's own words, never misnamed.
  const asPermissionRefusal = (err: unknown): never => {
    if (
      err instanceof CloudflareApiError &&
      (err.status === 401 || err.status === 403)
    ) {
      refuse(
        `the Cloudflare token may not keep ${zone.name}'s Cache Rules (${err.message}). ` +
          `Without its one rule Cloudflare never keeps the site's pages. ${ADD_CACHE_RULES_EDIT}`,
        CONNECT_CLOUDFLARE,
      );
    }
    throw err;
  };
  const rules = await readCacheRules(token, zone).catch(asPermissionRefusal);
  const plan = planCacheRules(rules);
  switch (plan.kind) {
    case "in-place":
      console.log(`  Edge cache rule: in place in ${zone.name}`);
      return;
    case "foreign":
      return refuse(
        `${zone.name} has Cache Rules this deploy did not write: ${plan.rules
          .map(describeCacheRule)
          .join(
            ", ",
          )}. The edge's cache policy is the code's (the site block's headers, ` +
          `one rule handing the decision to them), and a later rule overrides it. Delete ` +
          `${plan.rules.length === 1 ? "it" : "them"} in Cloudflare (Caching → Cache Rules), then deploy again.`,
      );
    case "write": {
      const stored = await writeCacheRules(token, zone, [
        EDGE_CACHE_RULE,
      ]).catch(asPermissionRefusal);
      // What Cloudflare kept must read back as ours, or every later deploy
      // would rewrite it forever: a comparison that cannot hold fails here.
      const after = planCacheRules(stored);
      if (after.kind !== "in-place") {
        throw new Error(
          `Cloudflare stored ${zone.name}'s Cache Rule differently from what was written ` +
            `(${after.kind === "write" ? after.why : "other rules appeared"}): ${JSON.stringify(stored)}`,
        );
      }
      console.log(`  Edge cache rule: written in ${zone.name} (${plan.why})`);
      return;
    }
  }
}

/**
 * The deployment's edge cache, or null when there is none (a `direct` edge,
 * or no public hostname). Refuses — before anything touches the host — when
 * Cloudflare's account is not connected, its token reads no zone for one of
 * the hostnames, may not purge one (probed with a tag nothing carries), or
 * may not keep its Cache Rule; writes the rule where it is missing.
 */
export async function resolveEdgeCache(
  target: DeployTarget,
): Promise<EdgePurge | null> {
  const { deployment, install } = target;
  if (deployment.edge === "direct" || deployment.hostnames.length === 0) {
    return null;
  }
  const caller = await deployNamespace();
  const token = await toBackend((origin) =>
    callEndpoint(
      getToken,
      {},
      {
        origin,
        // Asked as this checkout: only main's is handed the Cloudflare token
        // (auth's checkoutAccess), so a deploy from an agent's worktree is
        // refused before it purges the user's real edge.
        body: {
          providerId: CLOUDFLARE_PROVIDER_ID,
          caller,
        },
      },
    ),
  );
  if (!token.ok) {
    refuse(
      `this deployment's edge is cloudflare, so Cloudflare keeps its pages and every ship must purge them — ` +
        `but ${token.needsConsent ? "no Cloudflare account is connected" : `the Cloudflare token could not be read (${token.message})`}. ${SET_UP}`,
      CONNECT_CLOUDFLARE,
    );
  }
  const readable = await listZones(token.accessToken).catch((err: unknown) => {
    // The token is blamed only for what Cloudflare said of it: a call that
    // never got there is the network's, and anything else is a bug of ours,
    // thrown as is — never "connect Cloudflare".
    const dial = unreachableFailureIn(err);
    if (err instanceof Error && dial !== null)
      return refuse(err.message, null, dial);
    if (
      !(err instanceof CloudflareApiError) &&
      !(err instanceof CloudflareTokenTooWideError)
    )
      throw err;
    return refuse(
      `reading the Cloudflare token's zones failed: ${err.message}. ${SET_UP}`,
      CONNECT_CLOUDFLARE,
    );
  });
  const zones = new Map<string, CloudflareZone>();
  for (const hostname of deployment.hostnames) {
    const zone = zoneOfHostname(readable, hostname);
    if (zone === null) {
      refuse(
        `the Cloudflare token reads no zone for ${hostname} (it reads: ${
          readable.map((z) => z.name).join(", ") || "none"
        }). ${SET_UP}`,
        CONNECT_CLOUDFLARE,
      );
    }
    zones.set(zone.id, zone);
  }
  for (const zone of zones.values()) {
    await purgeCacheTags(token.accessToken, zone, [PROBE_TAG]).catch(
      (err: unknown) => {
        if (!(err instanceof CloudflareApiError)) throw err;
        refuse(
          `the Cloudflare token may not purge ${zone.name}'s cache (${err.message}). ${SET_UP}`,
          CONNECT_CLOUDFLARE,
        );
      },
    );
    await ensureEdgeCacheRule(token.accessToken, zone);
  }
  const tag = edgeDocumentCacheTag(install.compositionId);
  const accessToken = token.accessToken;
  return {
    zones: [...zones.values()],
    tag,
    async purge() {
      for (const zone of zones.values()) {
        await purgeCacheTags(accessToken, zone, [tag]);
      }
    },
  };
}

/**
 * The `afterRun` of a script that changes what the site serves (ship's
 * activation, converge's restart): purge the edge's pages once the script
 * ended, and say what to do when the session was lost before it did. A purge
 * failure is collected into `failures` for the caller to report once the
 * script's own verdict is out — never thrown here, where it would replace it.
 */
export function purgeAfterRun(
  edgePurge: EdgePurge,
  failures: string[],
): (outcome: { seenToEnd: boolean }) => Promise<void> {
  return async ({ seenToEnd }) => {
    const where = `${edgePurge.tag} in ${edgePurge.zones.map((z) => z.name).join(", ")}`;
    console.log(`  • purging the edge's pages (${where})`);
    if (!seenToEnd) {
      console.error(
        `deploy: the session ended before the script did, so it may still change the site after this purge — ` +
          `once the host has settled, run the same deploy again to purge it after the change.`,
      );
    }
    await edgePurge.purge().catch((err: unknown) => {
      if (!(err instanceof Error)) throw err;
      failures.push(err.message);
      console.error(`deploy: purging the edge failed: ${err.message}`);
    });
  };
}

/** Refuse, after a script that succeeded, when its purge did not. */
export function refuseOnPurgeFailures(failures: readonly string[]): void {
  if (failures.length === 0) return;
  refuse(
    `the change is live, but purging Cloudflare's copies of the site's pages failed: ${failures.join("; ")}\n` +
      `Until they expire (at most ${EDGE_DOCUMENT_MAX_AGE_SEC / 60} min, then one more visit each) visitors may read the previous pages. ` +
      `Fix the token (Settings → Accounts → Cloudflare) and deploy again.`,
    CONNECT_CLOUDFLARE,
  );
}
