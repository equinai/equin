import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { db, type DbExecutor } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { sshRun } from "@plugins/infra/plugins/ssh/server";
import { conversationIdKind } from "@plugins/tasks/plugins/task-ids/core";
import {
  WINDOW_DEFAULT_MINUTES,
  WINDOW_MAX_MINUTES,
} from "@plugins/auth/plugins/privileged-access/core";
import {
  definePermission,
  readGrant,
  readLiveGrant,
  releaseCall,
  type GrantRecord,
} from "@plugins/auth/plugins/privileged-access/server";
import { _deployDeployments } from "@plugins/apps/plugins/deploy/plugins/deployments/server";
import { _deployServers } from "@plugins/apps/plugins/deploy/plugins/servers/server";
import { deployServerIdKind } from "@plugins/apps/plugins/deploy/plugins/servers/core";
import { encodeWindowClose } from "../../core";
import { tier3Target } from "./tier3-target";

/** The tiers of box access a window opens (D6): 2 = the site's run user, 3 = root. */
const tier = z.union([z.literal(2), z.literal(3)]);

/**
 * What a `box.window` grant is for. A window is on a **server**; `site` is the
 * site it is about. A tier-2 window always names one (it is that site's run
 * user); a tier-3 window is root on the whole server and names the site it
 * was asked for, or none — a server that hosts no site ("none" is the key's
 * absence, as in the statement). `serverName` is the server's name as the
 * registry held it when the window was asked: what the user reads, never
 * signed (the statement names the id).
 */
export const BoxWindowScopeSchema = z
  .strictObject({
    server: z.string().min(1),
    serverName: z.string().optional(),
    site: z.string().min(1).optional(),
    tier,
  })
  .refine((s) => s.tier === 3 || s.site !== undefined, {
    message: "tier 2 is a site's run user: name the site",
  });
export type BoxWindowScope = z.infer<typeof BoxWindowScopeSchema>;

/** Where a box window is, as the user reads it: its site when it names one, else the server (its name; the id for a grant from before the name was recorded). */
export function boxWindowPlace(scope: BoxWindowScope): string {
  return scope.site ?? scope.serverName ?? scope.server;
}

/** The `./equin box` flag that addresses a window's box: its site, or the server by id (a registry name may hold a space or a quote). */
function boxFlag(scope: BoxWindowScope): string {
  return scope.site === undefined
    ? `--server ${scope.server}`
    : `--site ${scope.site}`;
}

/** What a window request resolved to: the server, and the site when it was asked by site. */
type WindowPlace =
  | { kind: "found"; serverId: string; serverName: string; site: string | null }
  | { kind: "refused"; message: string };

/**
 * Where a request's window is. By site: its one deployment's server. By
 * server (a name or an `srv-…` id from the servers registry): that server
 * itself, with no site — tier 3 only, since tier 2 is a site's run user. The
 * server's name is read from the registry here, never taken from the agent:
 * it is what the card the user signs under says.
 */
async function resolveWindowPlace(args: {
  site?: string | undefined;
  server?: string | undefined;
  tier: 2 | 3;
}): Promise<WindowPlace> {
  if ((args.site === undefined) === (args.server === undefined))
    return {
      kind: "refused",
      message:
        "name exactly one of site (a deployed site) and server (a machine in the servers registry).",
    };
  if (args.server !== undefined) {
    if (args.tier !== 3)
      return {
        kind: "refused",
        message: `tier ${args.tier} is a site's run user: name the site. A window asked by server is tier 3 (root).`,
      };
    const servers = await db
      .select({ id: _deployServers.id, name: _deployServers.name })
      .from(_deployServers)
      .where(
        or(
          eq(_deployServers.id, deployServerIdKind.key(args.server)),
          eq(_deployServers.name, args.server),
        ),
      );
    if (servers.length !== 1)
      return {
        kind: "refused",
        message:
          servers.length === 0
            ? `no server "${args.server}" in the servers registry. A machine with no site is registered by the user running \`./equin box enroll\`.`
            : `"${args.server}" matches ${servers.length} servers (${servers.map((s) => s.id).join(", ")}): pass the id.`,
      };
    const server = servers[0]!;
    return {
      kind: "found",
      serverId: server.id,
      serverName: server.name,
      site: null,
    };
  }
  const deployments = await db
    .select({
      compositionId: _deployDeployments.compositionId,
      serverId: _deployDeployments.serverId,
    })
    .from(_deployDeployments)
    .where(eq(_deployDeployments.compositionId, args.site ?? ""));
  if (deployments.length !== 1)
    return {
      kind: "refused",
      message:
        deployments.length === 0
          ? `no deployment of "${args.site}".`
          : `"${args.site}" is deployed on ${deployments.length} servers; box windows by site need it on one.`,
    };
  const deployment = deployments[0]!;
  const [server] = await db
    .select({ name: _deployServers.name })
    .from(_deployServers)
    .where(eq(_deployServers.id, deployServerIdKind.key(deployment.serverId)));
  if (server === undefined)
    return {
      kind: "refused",
      message: `"${args.site}" is deployed on ${deployment.serverId}, which is not in the servers registry.`,
    };
  return {
    kind: "found",
    serverId: deployment.serverId,
    serverName: server.name,
    site: deployment.compositionId,
  };
}

/**
 * `box.window`: a window to CHANGE a box — a deployed site's server at tier 2
 * (the site's run user) or 3 (root), or a server's own at tier 3 (a machine
 * that hosts no site). Enforced by the box itself: its `window-gate` verifies
 * the user's signature over the statement on every command, so what this
 * signs (`signedScope`) is the gate's wire format
 * (`box-window-statement.golden.json`, `window-gate.test.ts`).
 */
export const boxWindow = definePermission({
  id: "box.window",
  summary: "Run commands that change one of your servers",
  recorded: { elsewhere: "Every command, in the box's journal" },
  level: "signed",
  scope: BoxWindowScopeSchema,
  ask: {
    input: z.strictObject({
      site: z
        .string()
        .optional()
        .describe(
          "The deployed site (its composition, e.g. website). Exactly one of site and server.",
        ),
      server: z
        .string()
        .optional()
        .describe(
          "A machine in the servers registry that hosts no site, by name or srv-… id (tier 3 only). Exactly one of site and server.",
        ),
      tier: tier.describe(
        "2 = the site's run user (DB writes, restarts; needs site); 3 = root.",
      ),
    }),
    // The server's id and name are read from the registry here, never taken
    // from the agent: the name is what the card the user signs under says.
    async resolve(input) {
      const place = await resolveWindowPlace(input);
      if (place.kind === "refused") return place;
      return {
        kind: "scope",
        scope: {
          server: place.serverId,
          serverName: place.serverName,
          ...(place.site === null ? {} : { site: place.site }),
          tier: input.tier,
        },
      };
    },
  },
  title: (scope) =>
    `${scope.tier === 3 ? "Root" : "Site user"} on ${boxWindowPlace(scope)}`,
  subject: (scope) =>
    scope.site === undefined
      ? `run commands as root on ${boxWindowPlace(scope)} (tier 3)`
      : `run commands on ${scope.site}'s box as tier ${scope.tier} (${scope.tier === 3 ? "root" : "the site's run user"})`,
  lifetime: {
    kind: "window",
    defaultMinutes: WINDOW_DEFAULT_MINUTES,
    maxMinutes: WINDOW_MAX_MINUTES,
  },
  // The gate reads exactly these keys (and `notAfter`, the statement's own):
  // no `site` key for a window on a server that hosts none.
  signedScope: (scope, asker) => ({
    server: scope.server,
    ...(scope.site === undefined ? {} : { site: scope.site }),
    tier: scope.tier,
    taskId: asker.taskId,
  }),
  guidance: `A window to CHANGE a box: a deployed site's server (name the site), or a machine of the user's that hosts no site (name the server; tier 3 only). Reading needs none: \`./equin box run|sql\` (tier 1, read-only) works at any time. Scope: { site, tier } or { server, tier: 3 } — exactly one of site (a deployed site's composition, e.g. website) and server (a machine in the servers registry, by name or srv-… id). tier 2: commands as the site's own account equin-site-<site>, which may \`sudo -u svc-<site> …\` (the site's run user: its files, its database through \`./equin box sql --tier 2\`) and \`sudo systemctl restart|stop|start equin@<site>.service\`; nothing as another site, nothing else as root. tier 3: commands as root; ask for it only when tier 2 cannot do it. The box itself checks the user's signature and records every command. Once approved, run \`./equin box run --tier <n> --site <site> '<command>'\` (or \`--tier 3 --server <server>\` for a window asked by server: root, no TTY, 600 s per command). Reproduce on your own build first; a box window is for what only the deployed site can show or needs. The reason says what you will change on the box, e.g. 'Install pending updates, switch SSH to key-only'.`,
  opened(_grant, scope, opened) {
    const run = `./equin box run --tier ${scope.tier} ${boxFlag(scope)} '<command>'`;
    if (scope.site === undefined)
      return `Run commands in it until ${opened.until}:
  ${run}
Tier 3 runs as root: no TTY, 600 s per command. The machine verifies the window itself and records every command.`;
    return `Run commands in it until ${opened.until}:
  ${run}${
    scope.tier === 2
      ? `
  ./equin box sql --tier 2 --site ${scope.site} '<sql>'   # as the site's own database role: writes land`
      : ""
  }
${scope.tier === 2 ? "Tier 2 runs as equin-site-<site>: `sudo -u svc-<site> …` for the site's files, `sudo systemctl restart|stop|start equin@<site>` for its unit." : "Tier 3 runs as root."} The box verifies the window itself and records every command.`;
  },
  afterClose: () => "The box is told to close it: it runs no more commands.",
});

/** How an agent asks for a window on a box, as it types it: by site, or by server (tier 3). */
export function boxWindowAsk(
  place: { site: string } | { server: string },
  tier: 2 | 3,
): string {
  const where =
    "site" in place ? `site: "${place.site}"` : `server: "${place.server}"`;
  return `request_permission({ permission: "${boxWindow.id}", scope: { ${where}, tier: ${tier} }, reason })`;
}

/** How an agent hands its box window back, as it types it. */
export const BOX_WINDOW_RELEASE = releaseCall(boxWindow.id);

/**
 * A conversation's box window on `serverId` at `tier` — about `site`, or
 * about the server itself (`site: null`, tier 3) — as `./equin box` sends it
 * to the box: open (its statement and assertion), or why not.
 */
export async function readBoxWindow(
  exec: DbExecutor,
  args: {
    conversationId: string;
    serverId: string;
    site: string | null;
    tier: 2 | 3;
  },
): Promise<
  | { kind: "open"; grant: GrantRecord; statement: string; assertion: string }
  | { kind: "none" }
  | { kind: "other"; grant: GrantRecord; scope: BoxWindowScope }
> {
  const grant = await readLiveGrant(
    exec,
    conversationIdKind.parse(args.conversationId),
    boxWindow.id,
  );
  if (grant === null) return { kind: "none" };
  const scope = boxWindow.scopeOf(grant);
  if (
    grant.state !== "open" ||
    scope.server !== args.serverId ||
    (scope.site ?? null) !== args.site ||
    scope.tier !== args.tier ||
    grant.statement === null ||
    grant.assertion === null
  )
    return { kind: "other", grant, scope };
  return {
    kind: "open",
    grant,
    statement: grant.statement,
    assertion: grant.assertion,
  };
}

/**
 * End a closed box window on the box itself (`close <grantId>` through the
 * tier-3 key, whose forced command closes without a window). The box's own
 * expiry timer ends it at its `expiresAt` anyway; this ends it now. A box
 * that cannot be reached is retried (a network peer); a window that could
 * never have been opened there (no tier-3 key, no pinned host key) needs
 * nothing.
 */
export const closeBoxWindowJob = defineJob({
  name: "box-access.window-close",
  description:
    "Tells a box that a tier-2 / tier-3 window closed on main (released, session ended, expired, closed by the user), so the box refuses it at once.",
  hold: "instant",
  input: z.object({}),
  dedup: "none",
  // `kind`: the permission's name in an event emitted by the code from
  // before the permission registry (a close during the deploy that brought
  // it); drop it once no such event can be pending.
  event: z
    .object({
      grantId: z.string(),
      permission: z.string().optional(),
      kind: z.string().optional(),
      wasOpen: z.boolean(),
    })
    .passthrough(),
  run: async ({ event }) => {
    if (event === undefined || !event.wasOpen) return;
    if ((event.permission ?? event.kind) !== boxWindow.id) return;
    const grant = await readGrant(db, event.grantId);
    if (grant === null) return;
    const server = boxWindow.scopeOf(grant).server;
    const target = await tier3Target(server);
    if (target.kind === "none") {
      console.warn(
        `[box-access] ${grant.id}: ${target.why} for ${server}, so no window could have opened there; nothing to close`,
      );
      return;
    }
    const result = await sshRun(target.ssh, [encodeWindowClose(grant.id)]);
    if (!result.ok)
      throw new Error(
        `closing ${grant.id} on ${target.name} failed (${result.kind}): ${result.message}\n${result.stderr}`,
      );
  },
});
