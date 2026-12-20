import { join } from "node:path";
import { z } from "zod";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { ghApiCall } from "@plugins/integrations/plugins/github-cli/core";
import { SpawnFailedError } from "@plugins/infra/plugins/spawn/core";
import { exists } from "@plugins/packages/plugins/timed-fs/core";

/** The extension the forwarders run (`gh extension install cli/gh-webhook`). */
export const WEBHOOK_EXTENSION = "cli/gh-webhook";

/**
 * Where gh installs a precompiled extension's binary. The forwarder runs it
 * directly, never through the `gh` wrapper: a SIGTERM to the wrapper orphans
 * the extension, which keeps running and keeps its hook on the repo.
 */
const EXTENSION_BIN = join(
  HOME_DIR,
  ".local",
  "share",
  "gh",
  "extensions",
  "gh-webhook",
  "gh-webhook",
);

/** The two binaries a forwarder needs. */
export interface GhTools {
  gh: string;
  webhook: string;
}

/**
 * Whether this machine can run forwarders: `gh` on the PATH, and the
 * gh-webhook extension installed. A missing one is a state the health row
 * shows with its fix, not an error.
 */
export async function resolveGhTools(): Promise<
  | { kind: "ready"; tools: GhTools }
  | { kind: "not-set-up"; reason: string; fix: string | null }
> {
  const gh = Bun.which("gh");
  if (gh === null) {
    return {
      kind: "not-set-up",
      reason: "the GitHub CLI (gh) is not installed",
      fix: "brew install gh && gh auth login",
    };
  }
  if (!(await exists(EXTENSION_BIN))) {
    return {
      kind: "not-set-up",
      reason: "the gh webhook extension is not installed",
      fix: `gh extension install ${WEBHOOK_EXTENSION}`,
    };
  }
  return { kind: "ready", tools: { gh, webhook: EXTENSION_BIN } };
}

/**
 * `gh api <path>`, its JSON parsed by `schema`. Throws on any failure —
 * `GhUnreachableError` when GitHub was never reached, which the owed-work
 * ledger waits out instead of reporting (`./owed-work`).
 */
export async function ghApi<T>(
  gh: string,
  path: string,
  schema: z.ZodType<T>,
): Promise<T> {
  return parseGhAnswer(path, await ghApiCall(gh, [path]), schema);
}

/**
 * A REST read whose 404 is an answer, not a failure: `found` with the body
 * parsed by `schema`, or `not-found`. Any other failure throws.
 */
export async function ghApiFound<T>(
  gh: string,
  path: string,
  schema: z.ZodType<T>,
): Promise<{ kind: "found"; value: T } | { kind: "not-found" }> {
  try {
    return { kind: "found", value: await ghApi(gh, path, schema) };
  } catch (err) {
    if (err instanceof SpawnFailedError && isGhNotFound(err.stderr))
      return { kind: "not-found" };
    throw err;
  }
}

/** gh's own words for a 404 answer (`gh: Not Found (HTTP 404)`). */
export function isGhNotFound(stderr: string): boolean {
  return stderr.includes("(HTTP 404)");
}

/**
 * A `gh api` answer parsed by `schema`; a body it refuses throws naming the
 * read and the start of the body, so a crash says which read answered what.
 */
export function parseGhAnswer<T>(
  path: string,
  stdout: string,
  schema: z.ZodType<T>,
): T {
  const parsed = schema.safeParse(JSON.parse(stdout));
  if (parsed.success) return parsed.data;
  throw new Error(
    `[github-events] gh api ${path} answered a body its schema refuses (${z.prettifyError(parsed.error)}); body: ${stdout.trim().slice(0, 200)}`,
    { cause: parsed.error },
  );
}

/** The URL every forwarder hook GitHub creates points at. */
const FORWARDER_HOOK_URL = "https://webhook-forwarder.github.com/hook";

/**
 * The shell a forwarder runs as: delete the forwarder hook a hard-killed
 * forwarder left on the repo (a repo holds one, and a second start fails with
 * `422 Hook already exists`), then `exec` the extension — so the process the
 * daemon supervises, and SIGTERMs, IS the extension, which deletes its own
 * hook on the way out. Run at every spawn, respawns included, so the cleanup
 * can never be skipped.
 *
 * `$1` gh, `$2` the repo; the rest is the extension's argv.
 */
const FORWARD_SCRIPT = [
  "set -eu",
  'gh="$1"; repo="$2"; shift 2',
  `ids=$("$gh" api "repos/$repo/hooks" --jq '.[] | select(.config.url == "${FORWARDER_HOOK_URL}") | .id')`,
  'for id in $ids; do "$gh" api -X DELETE "repos/$repo/hooks/$id" >/dev/null; echo "deleted stale forwarder hook $id on $repo" >&2; done',
  'exec "$@"',
].join("\n");

/** The argv of one forwarder start. */
export function forwardArgv(opts: {
  tools: GhTools;
  repo: string;
  url: string;
  secret: string;
  events: readonly string[];
}): string[] {
  return [
    "/bin/sh",
    "-c",
    FORWARD_SCRIPT,
    "github-events-forward",
    opts.tools.gh,
    opts.repo,
    opts.tools.webhook,
    "forward",
    `--repo=${opts.repo}`,
    `--events=${opts.events.join(",")}`,
    `--url=${opts.url}`,
    `--secret=${opts.secret}`,
  ];
}

/**
 * The line the extension writes to stderr once its WebSocket to GitHub's
 * relay is open (`handleWebsocket` in cli/gh-webhook's forward.go) — again
 * at each reconnect it makes on its own. From then on a delivery reaches us.
 */
export const FORWARDER_READY_LINE = "Forwarding Webhook events from GitHub...";

const HookListSchema = z.array(
  z.object({
    id: z.number(),
    active: z.boolean(),
    config: z.object({ url: z.string().optional() }),
  }),
);

/** A forwarder hook GitHub holds on a repo. */
export interface ForwarderHookOnGitHub {
  id: string;
  active: boolean;
}

/**
 * The forwarder hooks GitHub holds on `repo` now. The script a forwarder
 * starts through leaves at most one; none means GitHub dropped it — it does
 * once the extension's relay socket is gone, e.g. across a machine sleep,
 * while the extension itself, its socket hung half-open, runs on
 * (2026-12-13: "found 0" at every dark wake for hours).
 */
export async function listForwarderHooks(
  gh: string,
  repo: string,
): Promise<ForwarderHookOnGitHub[]> {
  const hooks = await ghApi(gh, `repos/${repo}/hooks`, HookListSchema);
  return hooks
    .filter((h) => h.config.url === FORWARDER_HOOK_URL)
    .map((h) => ({ id: String(h.id), active: h.active }));
}

/** A ping asked of `repo`'s forwarder hook: its id, or there is no hook. */
export type ForwarderPing =
  | { kind: "pinged"; hookId: string }
  | { kind: "inactive"; hookId: string }
  | { kind: "no-hook" };

/**
 * Ask GitHub to ping `repo`'s forwarder hook. The ping GitHub sends when the
 * extension creates the hook races the extension's WebSocket dial: when it
 * lands first GitHub's relay answers 404 and the ping is lost — GitHub never
 * sends it again, so the forwarder would stay `connecting` and owe its
 * catch-up until the next restart (2026-12-01, equinai/equin). Asked once the
 * extension says its socket is open, the ping has a listener. Answers the
 * pinged hook's id (the forwarder's current hook), `inactive` when GitHub
 * deactivated it (not pinged: a ping says nothing of a hook that delivers
 * nothing), or `no-hook` when GitHub holds none. Either way the forwarder
 * lost it, and only a new start makes another.
 */
export async function pingForwarderHook(
  gh: string,
  repo: string,
): Promise<ForwarderPing> {
  const hooks = await listForwarderHooks(gh, repo);
  const [hook, ...more] = hooks;
  if (hook === undefined) return { kind: "no-hook" };
  if (more.length > 0)
    throw new Error(
      `[github-events] expected at most one forwarder hook on ${repo}, found ${hooks.length} (${hooks.map((h) => h.id).join(", ")})`,
    );
  if (!hook.active) return { kind: "inactive", hookId: hook.id };
  await ghApiCall(gh, ["-X", "POST", `repos/${repo}/hooks/${hook.id}/pings`]);
  return { kind: "pinged", hookId: hook.id };
}
