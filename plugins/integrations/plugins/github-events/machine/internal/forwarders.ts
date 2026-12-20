import { randomBytes } from "node:crypto";
import { endpointPath } from "@plugins/infra/plugins/endpoints/server";
import { servedGatewayPort } from "@plugins/infra/plugins/launcher/plugins/gateway-port/core";
import { namespaceUrl } from "@plugins/infra/plugins/namespace/core";
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import {
  defineDaemon,
  type DaemonTransition,
  type SupervisedDaemonInstance,
} from "@plugins/infra/plugins/spawn/plugins/daemon/server";
import {
  githubDeliveryEndpoint,
  type ForwarderState,
  type ForwarderStatus,
  type GitHubEventsStatus,
} from "../../core";
import { FORWARDED_EVENTS } from "./events";
import { reportServerError } from "@plugins/framework/plugins/server-core/core";
import { crashFieldsOf } from "@plugins/packages/plugins/error-subject/core";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";
import {
  FORWARDER_READY_LINE,
  forwardArgv,
  listForwarderHooks,
  pingForwarderHook,
  type GhTools,
} from "./gh";
import { githubEventsLog } from "./log";
import { createOwedWork } from "./owed-work";
import { sleptEnoughToLoseHook } from "./hook-loss";
import { hookIdOf, type ForwarderHook } from "./refusal";
import type { SleepStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { signatureMatches } from "./signature";
import {
  UnreachableError,
  unreachableCodeOfText,
  type UnreachableFailure,
} from "@plugins/packages/plugins/unreachable/core";
import { noteUnreachable } from "@plugins/infra/plugins/health/plugins/internet/server";

/**
 * One `gh webhook forward --repo=<repo>` per watched repo: GitHub creates a
 * temporary hook on the repo and streams its deliveries to the forwarder over
 * a WebSocket, which posts each to main's delivery endpoint — nothing has to
 * be reachable from the internet. Main only, on the publisher (the plugin's
 * `onReady` decides).
 */
export const forwarderDaemon = defineDaemon({
  name: "github-events.forwarder",
  description:
    "`gh webhook forward` per watched GitHub repo: streams its workflow_run / workflow_job / release deliveries to main's /api/github-events/deliveries, signed with a secret minted per start. Main only, on the checkout that publishes releases.",
  startedBy: "boot",
  where: "main",
  // Never gives up: a forwarder dies at once while the machine is offline,
  // and five rapid deaths (~30 s offline) left it stopped for good once the
  // network was back. A link to a remote peer outlasts any outage (as the
  // box-link tunnel: at most 2 min apart). A forwarder that can never work
  // stays `reconnecting` with its own words — attention, never folded.
  restart: {
    kind: "backoff",
    healthy: "survival",
    giveUp: "never",
    maxMs: 120_000,
  },
});

interface Forwarder {
  /** The secret of the current start; `null` before the first spawn. */
  secret: string | null;
  status: ForwarderStatus;
  /** The forwarder's last stderr line — what a death is explained with. */
  lastLine: string | null;
  /**
   * The last stderr line about its own way to GitHub — every line but one
   * about posting a delivery to main (`Error forwarding event: Post
   * "<main's delivery URL>": … connection refused` while main's gateway
   * restarts): what a death is read for a could-not-reach failure from.
   */
  lastGitHubLine: string | null;
  /**
   * The current start's hook on GitHub, as its ping or a delivery it signed
   * named it; `null` until then. A refused delivery is told apart by it
   * (`./refusal`).
   */
  hookId: string | null;
  /**
   * The sleep clock when this start's hook was last known held: its start
   * (the hook is created then), an accepted ping, a check that found it
   * active, a delivery it signed. A wake owes a hook check only once the
   * machine has slept long enough since to have cost it (`./hook-loss`).
   */
  heldAt: SleepStamp | null;
  /**
   * Why this start is being replaced (its hook is gone from GitHub), for the
   * `reconnecting` detail; `null` otherwise. Cleared by the next spawn.
   */
  lostHook: string | null;
  /**
   * Starts replaced for a lost hook since GitHub last reached this repo's
   * forwarder or the machine last woke: a fresh start that finds no hook of
   * its own right after a replacement, with no sleep between, is not a
   * sleep's doing, so it is reported, not replaced again (no replace loop).
   */
  replacedSinceConnect: number;
  /** The replacement of this start under way, joined by a second finder. */
  replacement: Promise<void> | null;
}

type Setup =
  | { kind: "off" }
  | { kind: "not-set-up"; reason: string; fix: string | null }
  | { kind: "on" };

let setup: Setup = { kind: "off" };
const forwarders = new Map<string, Forwarder>();
const instances = new Map<string, SupervisedDaemonInstance>();
const listeners = new Set<() => void>();

/** Call `fn` whenever the status changes. Returns the unsubscribe. */
export function onForwarderStatus(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed(): void {
  for (const fn of listeners) fn();
}

/** The status the health row reads. */
export function forwarderStatus(): GitHubEventsStatus {
  if (setup.kind !== "on") return setup;
  return {
    kind: "on",
    forwarders: [...forwarders.values()].map((f) => f.status),
  };
}

/** One repo's forwarder status, `null` when no forwarder runs for it. */
export function forwarderStatusOf(repo: string): ForwarderStatus | null {
  return forwarders.get(repo)?.status ?? null;
}

/** This backend runs no forwarder (not the publisher). */
export function markForwardersOff(): void {
  setup = { kind: "off" };
  changed();
}

/** The publisher cannot run forwarders: say why. */
export function markNotSetUp(reason: string, fix: string | null): void {
  setup = { kind: "not-set-up", reason, fix };
  changed();
}

function setState(
  repo: string,
  state: ForwarderState,
  detail: string | null,
  dial: UnreachableFailure | null = null,
): void {
  const f = forwarders.get(repo);
  if (f === undefined) return;
  f.status = { repo, state, detail, since: new Date().toISOString(), dial };
  changed();
}

/** Where a forwarder's start connects: its hook (the API) and the relay. */
const GITHUB_HOST = "github.com";

/**
 * A start that died without reaching GitHub, from its last words: noted with
 * the internet monitor (which asks whether the machine is offline) and kept
 * for the row. `null` when the words name no could-not-reach failure.
 */
function dialFailure(words: string | null): UnreachableFailure | null {
  if (words === null) return null;
  const code = unreachableCodeOfText(words);
  if (code === null) return null;
  return noteUnreachable(
    new UnreachableError({
      host: GITHUB_HOST,
      code,
      at: Date.now(),
      cause: new Error(words),
    }),
  );
}

/**
 * The pings the running forwarders owe (`./owed-work`): a forwarder whose
 * socket is open owes a ping until GitHub accepts one, or until it is
 * connected some other way. While owed it stays `connecting` — not confirmed
 * yet. A `gh` call a machine sleep cut (begun in a dark wake, its 30 s bound
 * spent at the next wake: report-1796708391-8i70kn, report-1796721464-crfnj4)
 * is asked again at once and logged; a wake asks again for any still owed;
 * a failure an awake machine met is reported.
 */
export const forwarderPings = createOwedWork({
  name: "github-events.ping",
  what: (repo) => `asking GitHub to ping ${repo}'s forwarder hook`,
  run: pingCurrentStart,
  // Only the sleep half: the ledger compares two sleep readings, no wall instant.
  sleepStamp: () => clockStampNow().sleep,
  report: (repo, err) =>
    reportServerError({
      message: `[github-events] asking GitHub to ping ${repo}'s forwarder hook failed (it stays connecting until a delivery arrives, asked again at its next reconnect or the next wake): ${err instanceof Error ? err.message : String(err)}`,
      ...crashFieldsOf(err, `github-events:ping:${repo}`),
    }),
  log: (line) => githubEventsLog.publish(line),
});

/** The gh binary the forwarders run with; `null` while none runs. */
let pingGh: string | null = null;

/** Ask GitHub to ping `repo`'s current start's hook, and learn its id. */
async function pingCurrentStart(repo: string): Promise<void> {
  const f = forwarders.get(repo);
  if (f === undefined || pingGh === null) return;
  const secret = f.secret;
  // Stamped before asking: an answer read after a sleep proves nothing of it.
  const asked = clockStampNow().sleep;
  const ping = await pingForwarderHook(pingGh, repo);
  // Still this start's: a respawn mints a new secret first.
  if (f.secret !== secret) return;
  if (ping.kind === "pinged") {
    f.hookId = ping.hookId;
    f.heldAt = asked;
    return;
  }
  await replaceLostHook(
    repo,
    f,
    ping.kind === "inactive"
      ? `GitHub deactivated its hook ${ping.hookId} (its relay socket closed, e.g. while the machine slept)`
      : "its hook is gone from GitHub (GitHub drops it once the relay socket closes, e.g. while the machine slept)",
  );
}

/**
 * The hook checks a wake owes every connected forwarder (`./owed-work`). A
 * machine sleep is when GitHub's relay drops a forwarder's socket, and with
 * it its hook, while the extension — its socket hung half-open, no read
 * deadline — runs on and forwards nothing. The wake is the signal: each
 * forwarder whose hook is known has it looked up, and a start whose hook is gone or
 * deactivated is replaced. Never a timer.
 */
export const forwarderHookChecks = createOwedWork({
  name: "github-events.hook-check",
  what: (repo) => `checking ${repo}'s forwarder hook is still on GitHub`,
  run: checkHookHeld,
  // Only the sleep half: the ledger compares two sleep readings, no wall instant.
  sleepStamp: () => clockStampNow().sleep,
  report: (repo, err) =>
    reportServerError({
      message: `[github-events] checking ${repo}'s forwarder hook after a wake failed (asked again at the next wake): ${err instanceof Error ? err.message : String(err)}`,
      ...crashFieldsOf(err, `github-events:hook-check:${repo}`),
    }),
  log: (line) => githubEventsLog.publish(line),
});

/**
 * This start's hook is known to be held now: it started, or a delivery it
 * signed has just arrived. A GitHub answer stamps the instant it was asked.
 */
function markHeld(f: Forwarder): void {
  f.heldAt = clockStampNow().sleep;
}

/**
 * The machine woke: check every forwarder whose hook is known still holds it
 * — once it slept long enough since the hook was last known held to have cost
 * it. A nap does not: a Mac in a 2 s sleep / 5 s dark-wake loop otherwise
 * listed every repo's hooks every ~10 s (report-1797731100-ddiyia).
 */
export function checkHooksAfterWake(): void {
  forwarderHookChecks.retryOwed();
  const now = clockStampNow().sleep;
  for (const [repo, f] of forwarders) {
    if (!sleptEnoughToLoseHook(f.heldAt, now)) continue;
    // A sleep long enough to explain a new loss: the no-loop rule holds per
    // awake stretch.
    f.replacedSinceConnect = 0;
    // Any start whose hook is known — `connecting` too: its ping was accepted
    // but GitHub's ping delivery may never have reached it.
    if (f.hookId !== null) forwarderHookChecks.owe(repo);
  }
}

/** Replace `repo`'s start when GitHub no longer holds its hook, active. */
async function checkHookHeld(repo: string): Promise<void> {
  const f = forwarders.get(repo);
  if (f === undefined || pingGh === null) return;
  const { secret, hookId } = f;
  // Not learnt yet: its start still owes a ping, which looks for itself.
  if (hookId === null) return;
  // Stamped before asking: an answer read after a sleep proves nothing of it.
  const asked = clockStampNow().sleep;
  const hook = (await listForwarderHooks(pingGh, repo)).find(
    (h) => h.id === hookId,
  );
  if (f.secret !== secret) return; // a new start since: its own hook
  if (hook?.active === true) {
    f.heldAt = asked;
    return;
  }
  await replaceLostHook(
    repo,
    f,
    hook === undefined
      ? `its hook ${hookId} is gone from GitHub (GitHub drops it once the relay socket closes, e.g. while the machine slept)`
      : `GitHub deactivated its hook ${hookId} (its relay socket closed, e.g. while the machine slept)`,
  );
}

/**
 * `repo`'s running start has no usable hook: only a new start makes one (the
 * extension creates its hook once, at start), so end it and start the next
 * at once — logged, and shown on the health row as `reconnecting` with why.
 */
async function replaceLostHook(
  repo: string,
  f: Forwarder,
  why: string,
): Promise<void> {
  const instance = instances.get(repo);
  if (instance === undefined || forwarders.get(repo) !== f) return;
  // A ping and a wake check can both find this start's hook gone: one replace.
  if (f.replacement !== null) return f.replacement;
  if (f.replacedSinceConnect > 0)
    throw new Error(
      `[github-events] ${repo}'s forwarder was just started again for a lost hook, and its new start has no usable hook either: ${why}. Something other than a sleep removes it (another \`gh webhook forward\` on this repo, a person, an admin policy); not replaced again until a delivery arrives or the machine wakes from a sleep`,
    );
  f.replacedSinceConnect += 1;
  f.lostHook = why;
  githubEventsLog.publish(`${repo}'s forwarder: ${why}; starting it again`);
  f.replacement = instance.replaceNow(why);
  await f.replacement;
}

/** GitHub pinged `repo`'s forwarder: it is connected, and owes no ping. */
export function markConnected(repo: string): void {
  forwarderPings.settle(repo);
  const f = forwarders.get(repo);
  if (f !== undefined) {
    f.replacedSinceConnect = 0;
    markHeld(f);
  }
  setState(repo, "connected", null);
}

/**
 * A delivery signed by `repo`'s current forwarder arrived: whatever its
 * event, deliveries flow, so the forwarder is connected. Answers whether
 * that is news (it was not `connected` yet) — the caller then owes the
 * catch-up a ping would have.
 */
export function markDelivered(repo: string): boolean {
  if (forwarders.get(repo)?.status.state === "connected") return false;
  markConnected(repo);
  return true;
}

function onTransition(repo: string, t: DaemonTransition): void {
  const f = forwarders.get(repo);
  if (f === undefined) return;
  switch (t.state) {
    case "starting":
      setState(repo, "connecting", null);
      return;
    case "running":
      // Running is not connected: GitHub's ping says that.
      return;
    case "respawning":
      // Its hook went with it: the next start owes a ping of its own.
      forwarderPings.settle(repo);
      forwarderHookChecks.settle(repo);
      // A lost hook is the reason when there is one: the start reached GitHub.
      if (f.lostHook !== null) setState(repo, "reconnecting", f.lostHook);
      else {
        setState(
          repo,
          "reconnecting",
          f.lastLine ?? t.lastError,
          dialFailure(f.lastGitHubLine ?? t.lastError),
        );
      }
      return;
    case "gave-up":
    case "exited":
      forwarderPings.settle(repo);
      forwarderHookChecks.settle(repo);
      setState(repo, "failed", f.lastLine ?? t.lastError);
      return;
    case "stopped":
      return;
  }
}

/** The address main's backend receives deliveries on, through the gateway. */
function deliveryUrl(): string {
  return namespaceUrl(
    runtimeNamespace(),
    endpointPath(githubDeliveryEndpoint, {}),
    servedGatewayPort(),
  );
}

/** Start one forwarder per repo (idempotent per repo). */
export function startForwarders(
  tools: GhTools,
  repos: readonly string[],
): void {
  setup = { kind: "on" };
  pingGh = tools.gh;
  const url = deliveryUrl();
  const deliveryHost = new URL(url).host;
  for (const repo of repos) {
    if (forwarders.has(repo)) continue;
    const forwarder: Forwarder = {
      secret: null,
      status: {
        repo,
        state: "connecting",
        detail: null,
        since: new Date().toISOString(),
        dial: null,
      },
      lastLine: null,
      lastGitHubLine: null,
      hookId: null,
      heldAt: null,
      lostHook: null,
      replacedSinceConnect: 0,
      replacement: null,
    };
    forwarders.set(repo, forwarder);
    const instance = forwarderDaemon.spawnProcess({
      instance: repo,
      // Read at every spawn: each start signs with a secret of its own, so a
      // delivery from a forwarder that is gone no longer verifies.
      argv: () => {
        forwarder.secret = randomBytes(32).toString("hex");
        forwarder.lastLine = null;
        forwarder.lastGitHubLine = null;
        forwarder.hookId = null;
        // Its hook is created at this start.
        markHeld(forwarder);
        forwarder.lostHook = null;
        forwarder.replacement = null;
        return forwardArgv({
          tools,
          repo,
          url,
          secret: forwarder.secret,
          events: FORWARDED_EVENTS,
        });
      },
      onStderrLine: (line) => {
        const text = line.trim();
        if (text === "") return;
        forwarder.lastLine = text;
        if (!text.includes(deliveryHost)) forwarder.lastGitHubLine = text;
        // Its socket is open: ask for the ping the hook's creation may have
        // sent before anyone listened (`pingForwarderHook`).
        if (text === FORWARDER_READY_LINE) forwarderPings.owe(repo);
      },
      onState: (t) => onTransition(repo, t),
    });
    instances.set(repo, instance);
  }
  changed();
}

/** Stop every forwarder: SIGTERM, so each deletes its hook on GitHub. */
export async function stopForwarders(): Promise<void> {
  const running = [...instances.values()];
  instances.clear();
  forwarders.clear();
  forwarderPings.forgetAll();
  forwarderHookChecks.forgetAll();
  pingGh = null;
  await Promise.all(running.map((i) => i.stop()));
  setup = { kind: "off" };
  changed();
}

/**
 * A delivery `repo`'s current forwarder signed came from hook `hookId`
 * (its `X-GitHub-Hook-ID`): that is the current start's hook.
 */
export function markHook(repo: string, header: string | null): void {
  const f = forwarders.get(repo);
  const hookId = hookIdOf(header);
  if (f !== undefined && hookId !== null) {
    f.hookId = hookId;
    markHeld(f);
  }
}

/** Every running forwarder's repo and current hook, for a refusal to name. */
export function forwarderHooks(): ForwarderHook[] {
  return [...forwarders].map(([repo, f]) => ({ repo, hookId: f.hookId }));
}

/**
 * The repo whose forwarder signed `body`: the one whose current secret
 * verifies `header`. `null` when none does — not ours, or from a start that
 * is gone.
 */
export function repoSigning(
  body: Uint8Array,
  header: string | null,
): string | null {
  for (const [repo, f] of forwarders) {
    if (f.secret !== null && signatureMatches(f.secret, body, header))
      return repo;
  }
  return null;
}
