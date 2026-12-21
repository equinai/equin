import {
  sendEndpointRequest,
  readEndpointResponse,
} from "@plugins/infra/plugins/endpoints/core";
import { agentOriginHeaders } from "@plugins/infra/plugins/request-origin/core";
import {
  revertAgentWrites,
  type AgentWritesRevertOutcome,
} from "@plugins/infra/plugins/request-origin/plugins/agent-write-ledger/core";
import { browserSessionSource } from "./protocol";
import { awakeTimeoutSignal } from "@plugins/packages/plugins/deadline/core";

const REVERT_MS = 30_000;

/**
 * Revert the durable writes ONE conversation's browser session made on one
 * deploy — its own request-origin source only, so another conversation's
 * session or an e2e run on the same deploy keeps theirs.
 *
 * The host calls it when it closes a session. A backend calls it itself for
 * the sessions a host that DIED still listed (SIGKILL, OOM): their writes sit
 * in each target's on-disk ledger, and nothing else will ever revert them.
 */
export async function revertSessionWrites(
  /** A deploy the session stamped: `http://<namespace>.localhost:<port>`. */
  origin: string,
  conversationId: string,
): Promise<AgentWritesRevertOutcome> {
  const source = browserSessionSource(conversationId);
  // Built and read through the endpoint's contract; sent with a raw fetch
  // because this module also runs in the agent-browser host, which cannot
  // import `endpoints/server`'s callEndpoint (see exempt/).
  const res = await sendEndpointRequest(
    (path, init) => fetch(`${origin}${path}`, init),
    revertAgentWrites,
    {},
    {
      headers: agentOriginHeaders(source),
      body: { scope: "source", source },
      signal: awakeTimeoutSignal(REVERT_MS),
    },
  );
  return await readEndpointResponse(
    revertAgentWrites,
    res,
    (status, rawBody) =>
      `[agent-browser] reverting ${source}'s writes on ${origin} failed: HTTP ${status} ${rawBody ?? ""}`,
  );
}

/**
 * Revert a session's writes on every deploy it stamped — its own build, main,
 * another worktree it was pointed at. Each is tried even when one fails (a
 * deploy torn down since cannot answer), and the failures throw together.
 * Answers what was put back, one line per entry (`<ledger>: <key> on <deploy>`).
 */
export async function revertSessionWritesOn(
  origins: readonly string[],
  conversationId: string,
): Promise<string[]> {
  const failures: string[] = [];
  const reverted: string[] = [];
  for (const origin of origins) {
    try {
      const outcome = await revertSessionWrites(origin, conversationId);
      for (const row of outcome.reverted)
        reverted.push(`${row.label}: ${row.key} on ${origin}`);
    } catch (err) {
      if (!(err instanceof Error)) throw err;
      failures.push(err.message);
    }
  }
  if (failures.length > 0) throw new Error(failures.join("\n"));
  return reverted;
}
