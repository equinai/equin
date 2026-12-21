import { z } from "zod";
import { originOf } from "@plugins/infra/plugins/request-origin/core";
import { isMain } from "@plugins/infra/plugins/runtime-identity/core";
import { jsonResponse } from "@plugins/packages/plugins/floor-compat/core";
import { defineRequestSink } from "@plugins/primitives/plugins/report-sink/core";
import {
  writeCallerOf,
  type EndpointAccess,
} from "@plugins/framework/plugins/principal/core";

/**
 * Main is read-only for agent sessions: on main's backend, a write carrying the
 * agent-origin headers (`originOf` says `agent` — every request an automated
 * browser session issues) is refused before its handler runs, unless its
 * endpoint declares itself safe for one. Design:
 * `research/2026-10-22-global-main-read-only-for-agent-sessions.md`.
 *
 * Why an endpoint opts OUT rather than in: a new endpoint is protected without
 * anyone remembering to ask. The arms are a closed union, so the reason is
 * stated and grep-able:
 *
 * - `"telemetry"` — writes only observability data (logs, latency samples,
 *   reports): an agent's session produces them like a user's, and refusing them
 *   would hide the agent's own failures.
 * - `"agent-control"` — only ever acts on the agent session's own writes (the
 *   agent-write ledger's revert).
 * - `"proposal"` — only ever stores a proposal the user reviews before
 *   anything else changes, and the files it references (`tasks/proposals`: a
 *   worktree hands an agent's edit of a record to main, and the user accepts
 *   or rejects it there).
 * - `"agent-channel"` — the agents' own API into main (the MCP transport, the
 *   compaction-context hook): each tool behind it is designed for agents and
 *   checks its own scope.
 * - `"build-control"` — main's auto-build and the gateway talking to main's
 *   backend about its own lifecycle (restart-skip adopt, the boot report);
 *   they change no user data.
 * - `"deploy-delivery"` — the deploy CLI on this machine reading what a
 *   deploy needs from main (the approved secret env converge delivers): a
 *   POST that writes nothing, its handler refusing every browser. The deploy
 *   it serves was started by the user (the Deploy app, `./equin deploy`).
 * - `"deploy-request"` — an agent asking main to have a deployed site run a
 *   commit `main` already holds (`apps/deploy/deploy-requests`,
 *   `./equin deploy update`): the body names neither code, host nor verb, so
 *   it can only ship what the user's main already is, through the same
 *   `update`, deploy gates and health gate the Deploy app's button runs.
 * - `"privileged-window"` — central asking main whether a window the user
 *   approved with a passkey (`auth/privileged-access`) admits one write, which
 *   it records: refused unless that window is open, so it grants nothing the
 *   user did not.
 *
 * The same declaration admits a write from a TOOL (no browser behind it) on
 * main: see {@link agentWriteGate} and the main write gate design,
 * `research/2026-11-27-global-main-write-gate-privileged-access.md`.
 */
export type AgentWrite =
  | "telemetry"
  | "agent-control"
  | "proposal"
  | "agent-channel"
  | "build-control"
  | "deploy-delivery"
  | "deploy-request"
  | "privileged-window";

/** Methods that cannot write — never gated, and never declare `agentWrite`. */
export const SAFE_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "OPTIONS",
]);

const REFUSED_STATUS = 403;

const refusedBody = z.object({
  reason: z.enum(["agent-write-refused", "main-write-refused"]),
  route: z.string(),
  message: z.string(),
});

/** The one sentence a refused agent reads (the failed request, a toast, the console). */
export function agentWriteRefusedMessage(route: string): string {
  return (
    `main is read-only for agent sessions: ${route} was refused before it ran. ` +
    `Reproduce on your own build (./equin build) and drive that instead.`
  );
}

/**
 * `403 { reason: "agent-write-refused", route, message }`. 403 sits below the
 * crash-report threshold (`reports/endpoint-errors` files 5xx and validation
 * 400s only), and `fetchEndpoint` recognises the body
 * (`isAgentWriteRefusal`) so no other collector files it either.
 */
export function agentWriteRefusedResponse(route: string): Response {
  return jsonResponse(
    {
      reason: "agent-write-refused",
      route,
      message: agentWriteRefusedMessage(route),
    } satisfies z.infer<typeof refusedBody>,
    { status: REFUSED_STATUS },
  );
}

/**
 * Whether a response's status and parsed body are one of main's write
 * refusals: the agent browser's (`agent-write-refused`) or a tool's
 * (`main-write-refused`, the main write gate).
 */
export function isAgentWriteRefusal(status: number, body: unknown): boolean {
  return status === REFUSED_STATUS && refusedBody.safeParse(body).success;
}

/**
 * The header carrying a main-write window's token (`request_permission`'s `main.write`, the
 * user approves it): sent by an agent's `curl`, script or agent browser on its
 * writes to main while its window is open.
 */
export const MAIN_WRITE_GRANT_HEADER = "x-equin-grant";

/** The sentence a tool refused by the main write gate reads. */
export function mainWriteRefusedMessage(route: string): string {
  return (
    `main only accepts changes from the user's browser: ${route} was refused before it ran. ` +
    `Reproduce on your own build (./equin url prints it). If this change really must land on main, ` +
    `ask for a write window with the MCP tool request_permission({ permission: "main.write", scope: {}, reason }); the user approves it with Touch ID, ` +
    `and you send its token as the ${MAIN_WRITE_GRANT_HEADER} header.`
  );
}

/**
 * `403 { reason: "main-write-refused", route, message }`: below the
 * crash-report threshold, and recognised by `fetchEndpoint` like the agent
 * refusal (`isAgentWriteRefusal`).
 */
export function mainWriteRefusedResponse(
  route: string,
  message: string,
): Response {
  return jsonResponse(
    {
      reason: "main-write-refused",
      route,
      message,
    } satisfies z.infer<typeof refusedBody>,
    { status: REFUSED_STATUS },
  );
}

/**
 * One write on main that no browser of the user's sent, asked of the main
 * write authority before it runs:
 *
 * - `tool` — no `Sec-Fetch-Site`, no `Origin` (`curl`, a script, the CLI);
 * - `unknown` — an `Origin` without `Sec-Fetch-Site` (see `writeCallerOf`);
 * - `agent-browser` — the agent browser (`originOf` says `agent`), asked
 *   only when it carries a window's token: without one it is refused as
 *   before, never asked.
 *
 * Only owner-only routes are asked about a tool: a visitor / public / content
 * route is not the owner's, so its callers are not the user by design.
 */
export interface MainWriteAsk {
  readonly method: string;
  /** The declared route, e.g. `POST /api/config-orphans/discard`. */
  readonly route: string;
  /** The request's own path (the route with its params filled). */
  readonly path: string;
  readonly caller: "tool" | "unknown" | "agent-browser";
  /** The caller's User-Agent (`curl/8.7.1`, `Bun/1.3.2`), or null. */
  readonly userAgent: string | null;
  /** The {@link MAIN_WRITE_GRANT_HEADER} it sent, or null. */
  readonly grantToken: string | null;
  readonly at: Date;
}

/** The authority's answer: run the write, or refuse it with a sentence. */
export type MainWriteAnswer =
  | { readonly kind: "allow" }
  | { readonly kind: "refuse"; readonly message: string };

/**
 * Who decides a {@link MainWriteAsk}: `auth/privileged-access` (its
 * `sinkHandlers`), which knows whether the gate enforces and which windows
 * are open, and records what it saw (the watch list, the window's audit).
 * Always handled: a process that starts only some plugins still starts it.
 */
export const mainWriteAuthority = defineRequestSink<
  MainWriteAsk,
  Promise<MainWriteAnswer>
>("infra/plugins/endpoints:mainWriteAuthority", { alwaysHandled: true });

/** The per-request test of a gated route: a refusal, or null to run it. */
export type AgentWriteGate = (
  req: Request,
) => Response | null | Promise<Response | null>;

/**
 * The gate for one endpoint, decided once at registration: `null` when it can
 * never act (a safe method, a declared `agentWrite`, a backend that is not
 * main's — so a worktree pays nothing per request), else the per-request test.
 * Per request, on main:
 *
 * - a write from the user's browser runs, untouched (no await);
 * - the agent browser's write is refused, as before — unless it carries a
 *   window's token, which the authority checks;
 * - an owner-only write no browser sent is asked of {@link mainWriteAuthority}
 *   (`research/2026-11-27-global-main-write-gate-privileged-access.md`): it
 *   runs with an open window's token, else it is listed and — once the user
 *   switched the gate to enforce — refused.
 *
 * Fails closed: with no authority attached, a gated write is refused.
 * The server reads the declaration, never a header a client stamps.
 */
export function agentWriteGate(endpoint: {
  route: string;
  method: string;
  agentWrite?: AgentWrite;
  agentReverted?: true;
  access?: EndpointAccess;
}): AgentWriteGate | null {
  if (SAFE_METHODS.has(endpoint.method)) {
    if (endpoint.agentReverted !== undefined) {
      throw new Error(
        `implement(${endpoint.route}): agentReverted is only meaningful on a write (non-GET) endpoint`,
      );
    }
    if (endpoint.agentWrite !== undefined) {
      // Fail loudly at boot: a read cannot write, so the declaration is a
      // misunderstanding the reader of the contract would be misled by.
      throw new Error(
        `implement(${endpoint.route}): agentWrite is only meaningful on a write (non-GET) endpoint`,
      );
    }
    return null;
  }
  if (endpoint.agentWrite !== undefined || !isMain()) return null;
  const { route, method } = endpoint;
  const ownerOnly =
    endpoint.access === undefined || endpoint.access === "owner";
  return (req) => {
    const grantToken = req.headers.get(MAIN_WRITE_GRANT_HEADER);
    const agent = originOf(req).kind === "agent";
    if (agent && grantToken === null) return agentWriteRefusedResponse(route);
    if (!agent && !ownerOnly) return null;
    const caller = agent ? "agent-browser" : writeCallerOf(req);
    if (caller === "browser") return null;
    return ask(route, {
      method,
      route,
      path: new URL(req.url, "http://localhost").pathname,
      caller,
      userAgent: req.headers.get("user-agent"),
      grantToken,
      at: new Date(),
    });
  };
}

async function ask(
  route: string,
  write: MainWriteAsk,
): Promise<Response | null> {
  const pending = mainWriteAuthority.emit(write);
  if (pending === undefined) {
    return mainWriteRefusedResponse(
      route,
      `main's write gate has no authority attached on this backend (auth/privileged-access), so ${route} was refused before it ran.`,
    );
  }
  const answer = await pending;
  return answer.kind === "allow"
    ? null
    : mainWriteRefusedResponse(route, answer.message);
}
