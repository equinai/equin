import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DbExecutor } from "@plugins/database/server";
import {
  MAIN_WRITE_GRANT_HEADER,
  mainWriteRefusedMessage,
  type MainWriteAnswer,
  type MainWriteAsk,
} from "@plugins/infra/plugins/endpoints/core";
import {
  GATE_ROW_ID,
  WINDOW_DEFAULT_MINUTES,
  WINDOW_MAX_MINUTES,
  type MainWriteWatchEvent,
  type PrivilegedGrantId,
} from "../../core";
import { audit } from "./audit";
import { closeGrant, countWrite, findGrantByToken } from "./grants";
import { definePermission } from "./permissions";
import { _mainWriteGate } from "./tables";

/** How an agent asks for a window of writes to main, as it types it. */
const ASK =
  'request_permission({ permission: "main.write", scope: {}, reason })';

/**
 * `main.write`: writes to main (the user's own instance) from an agent's
 * tools, for a while. Enforced here, by main's gate ({@link decideMainWrite}):
 * the grant's bearer token, sent on each write.
 */
export const mainWrite = definePermission({
  id: "main.write",
  summary: "Change main, your own instance",
  level: "signed",
  // D11: on a Mac with no passkey and none possible, a click opens main.
  signedFallback: "click-while-no-passkey",
  credential: "token",
  recorded: "writes",
  scope: z.strictObject({}),
  title: () => "Write to main",
  subject: () => "change main",
  lifetime: {
    kind: "window",
    defaultMinutes: WINDOW_DEFAULT_MINUTES,
    maxMinutes: WINDOW_MAX_MINUTES,
  },
  // A wire format: main verifies these bytes (statement.golden.json).
  signedScope: (_scope, asker) => ({ conversationId: asker.conversationId }),
  guidance: `Change main (the user's own instance) for a while. Main only accepts changes from the user's browser: a write from your curl, a script or the agent browser is refused (or, until the user turns enforcement on, listed) unless you hold an open window. Scope: {} (nothing to choose). Use it only when the change really must land on main — reproduce and test on your own build first (./equin url prints it). Once approved you are woken with a token: send it as the \`${MAIN_WRITE_GRANT_HEADER}: <token>\` header on each write to main. Every write you make with it is listed to the user live. The reason says what you will change on main, e.g. 'Re-run the failed backup job to confirm the fix'.`,
  opened(_grant, _scope, opened) {
    if (opened.token === null)
      throw new Error("main.write opened without its token");
    return `Send this header on each write to main until ${opened.until}:
  ${MAIN_WRITE_GRANT_HEADER}: ${opened.token}
Every write is listed to the user.`;
  },
  afterClose: () => "Its token no longer writes to main.",
});

/** Whether the gate refuses (true) or only lists (false) a tool's write without a window. */
export async function readEnforce(exec: DbExecutor): Promise<boolean> {
  const [row] = await exec
    .select({ enforce: _mainWriteGate.enforce })
    .from(_mainWriteGate)
    .where(eq(_mainWriteGate.gate, GATE_ROW_ID))
    .limit(1);
  return row?.enforce ?? false;
}

export async function setEnforce(
  exec: DbExecutor,
  enforce: boolean,
): Promise<void> {
  const now = new Date();
  await exec
    .insert(_mainWriteGate)
    .values({ gate: GATE_ROW_ID, enforce, changedAt: now })
    .onConflictDoUpdate({
      target: _mainWriteGate.gate,
      set: { enforce, changedAt: now },
    });
  await audit(
    exec,
    "enforce.changed",
    enforce
      ? "Main refuses a tool's write without an open window"
      : "Main lists a tool's write without an open window, and runs it",
  );
}

/**
 * The gate's decision for a write on main no browser of the user's sent
 * (`mainWriteAuthority`, infra/endpoints):
 *
 * - with a token: allowed while its window is open and unexpired (counted and
 *   audited), else refused saying why — even in watch mode, so an agent never
 *   believes a dead window still works;
 * - without one: listed in the watch list (`watch`), and refused only once
 *   the user switched the gate to enforce.
 */
export async function decideMainWrite(
  exec: DbExecutor,
  ask: MainWriteAsk,
  watch: (event: MainWriteWatchEvent) => void,
): Promise<MainWriteAnswer> {
  if (ask.grantToken !== null) {
    const grant = await findGrantByToken(exec, ask.grantToken);
    // A token another permission minted opens nothing on main.
    if (grant === null || grant.permission !== mainWrite.id)
      return {
        kind: "refuse",
        message: `${ask.route} was refused: the ${MAIN_WRITE_GRANT_HEADER} token opens no window on main. Ask for one with ${ASK}.`,
      };
    if (grant.state !== "open")
      return {
        kind: "refuse",
        message: `${ask.route} was refused: your window ${grant.id} is closed (${grant.closeReason ?? grant.state}). If main still must change, ask again with ${ASK}.`,
      };
    if (
      grant.expiresAt === null ||
      grant.expiresAt.getTime() <= ask.at.getTime()
    ) {
      await closeGrant(exec, grant.id, "expired", ask.at);
      return {
        kind: "refuse",
        message: `${ask.route} was refused: your window ${grant.id} ran out at ${grant.expiresAt?.toISOString() ?? "?"}. If main still must change, ask again with ${ASK}.`,
      };
    }
    await countWrite(exec, grant.id, ask.at);
    await audit(
      exec,
      "write.allowed",
      `${ask.method} ${ask.path} (${ask.caller})`,
      {
        grantId: grant.id as PrivilegedGrantId,
        at: ask.at,
      },
    );
    return { kind: "allow" };
  }
  const caller = ask.caller;
  if (caller === "agent-browser")
    throw new Error(
      "decideMainWrite: the agent browser is asked about only with a token",
    );
  watch({
    method: ask.method,
    route: ask.route,
    path: ask.path,
    caller,
    userAgent: ask.userAgent,
    at: ask.at,
  });
  if (!(await readEnforce(exec))) return { kind: "allow" };
  return { kind: "refuse", message: mainWriteRefusedMessage(ask.route) };
}
