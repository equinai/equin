import { z } from "zod";
import type { DbExecutor } from "@plugins/database/server";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import {
  ACCOUNT_WINDOWS_MAX,
  PROVIDER_ID_RE,
  WINDOW_DEFAULT_MINUTES,
  WINDOW_MAX_MINUTES,
  type AccountWindows,
  type AccountWriteAnswer,
  type PrivilegedGrantId,
} from "../../core";
import { announceAccountWindow } from "./announce";
import { audit } from "./audit";
import { closeGrant, countWrite, openGrantsWithScope } from "./grants";
import { definePermission, type GrantRecord } from "./permissions";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";

/** How an agent asks for live writes to an account, as it types it. */
const ASK =
  'request_permission({ permission: "account.write", scope: { provider }, reason })';

/**
 * `account.write` (D16 part B): live writes to ONE of the user's real accounts
 * from ONE agent checkout, for a while. Enforced by central, which asks main
 * per write ({@link decideAccountWrite}). The checkout is the asking
 * conversation's own — never the agent's word — so a window reaches only the
 * copy that asked.
 */
export const accountWrite = definePermission({
  id: "account.write",
  summary: "Write live to one of your real accounts from an agent's worktree",
  recorded: "writes",
  level: "signed",
  scope: z.strictObject({
    /** The agent checkout (its attempt id) whose backends may write. */
    checkout: z
      .string()
      .min(1)
      .refine((c) => c !== MAIN_WORKTREE_NAME, {
        message:
          "main is the user's own app and already writes to their accounts: an account window is for an agent checkout",
      }),
    /** The account's provider (`google`). */
    providerId: z
      .string()
      .regex(PROVIDER_ID_RE, "not an account provider id (google, notion, …)"),
  }),
  ask: {
    input: z.strictObject({
      provider: z
        .string()
        .describe(
          'The account\'s provider id, as Settings → Accounts lists it: "google" for Gmail.',
        ),
    }),
    // A worktree lives at <root>/<attemptId> (conversations/workspace's
    // pathFor): its checkout IS the attempt id.
    resolve: (input, asker) =>
      Promise.resolve({
        kind: "scope",
        scope: { checkout: asker.checkout, providerId: input.provider },
      }),
  },
  title: (scope) => `Live writes to ${scope.providerId}`,
  subject: (scope) =>
    `write live to the real ${scope.providerId} account from ${scope.checkout} (every write that copy makes, background jobs' too, each logged)`,
  lifetime: {
    kind: "window",
    defaultMinutes: WINDOW_DEFAULT_MINUTES,
    maxMinutes: WINDOW_MAX_MINUTES,
  },
  // A wire format: main verifies these bytes (statement.golden.json).
  signedScope: (scope) => ({
    checkout: scope.checkout,
    providerId: scope.providerId,
  }),
  guidance: `Let YOUR worktree's app write to one of the user's real accounts (Gmail's Done all, Send, Label…) for a while. An agent worktree only reads the user's accounts: its writes are refused unless you hold an open window for that account. Scope: { provider } — the account's provider id as Settings → Accounts lists it ("google" for Gmail); the checkout is yours, never a parameter. Use it only when the bug shows on the real account alone — reproduce on test data first. These writes really change the user's account: say exactly what you will do, e.g. 'Archive 3 Inbox threads to check Done all reaches Gmail'. Once approved your worktree's app shows a banner, and every write it makes to that account is logged to the user. Nothing to send: while the window is open EVERY write your app makes to that account goes through — background jobs' too, not only the ones you trigger. Only OAuth accounts whose tokens expire (Google) can open one; each write gets a token narrowed to the scopes it asked for.`,
  opened: (_grant, scope, opened) =>
    `Until ${opened.until}, EVERY write your worktree's app makes to the user's real ${scope.providerId} account goes through for real — yours and its background jobs' alike; nothing to send. Each is logged to the user, and the app shows a banner. Do only what you asked for.`,
  afterClose: () => "Your worktree only reads the account again.",
  // The checkout's banner reads its windows again. Detached: a checkout that
  // cannot be told must not fail whoever changed the grant.
  onChange(grant) {
    void runTracked("privileged-access.announce-account-window", () =>
      announceAccountWindow(accountWrite.scopeOf(grant).checkout),
    );
  },
});

/**
 * Central's question before it hands `checkout` the `providerId` account's own
 * token for one write (`what`): allowed while a window the user approved for
 * that checkout and account is open and unexpired — the write counted and
 * audited before the answer, so no live write goes unlogged — else refused
 * saying how to ask. An expired window found here is closed.
 */
export async function decideAccountWrite(
  exec: DbExecutor,
  ask: { checkout: string; providerId: string; what: string; at: Date },
): Promise<{ answer: AccountWriteAnswer; changed: GrantRecord | null }> {
  const open = await openGrantsWithScope(
    exec,
    accountWrite.id,
    { checkout: ask.checkout, providerId: ask.providerId },
    ACCOUNT_WINDOWS_MAX,
  );
  let expired: GrantRecord | null = null;
  for (const grant of open) {
    if (
      grant.expiresAt === null ||
      grant.expiresAt.getTime() <= ask.at.getTime()
    ) {
      expired =
        (await closeGrant(exec, grant.id, "expired", ask.at)) ?? expired;
      continue;
    }
    const bumped = await countWrite(exec, grant.id, ask.at);
    // Closed between the read and the bump: not this window.
    if (bumped === null) continue;
    await audit(
      exec,
      "write.allowed",
      `${ask.providerId} ${ask.what} (from ${ask.checkout})`,
      { grantId: grant.id as PrivilegedGrantId, at: ask.at },
    );
    return {
      answer: {
        kind: "allow",
        grantId: grant.id,
        expiresAt: grant.expiresAt.toISOString(),
      },
      changed: bumped,
    };
  }
  return {
    answer: {
      kind: "refuse",
      message: `${ask.checkout} holds no open window for live writes to the user's ${ask.providerId} account${expired === null ? "" : ` (${expired.id} ran out)`}: an agent checkout only reads it. Test on your own data first; if only the real account shows the bug, ask the user with ${ASK}.`,
    },
    changed: expired,
  };
}

/** The open, unexpired account windows of `checkout` (what its banner shows). */
export async function openAccountWindows(
  exec: DbExecutor,
  checkout: string,
  now: Date,
): Promise<AccountWindows> {
  const rows = await openGrantsWithScope(
    exec,
    accountWrite.id,
    { checkout },
    ACCOUNT_WINDOWS_MAX,
  );
  return {
    windows: rows.flatMap((g) => {
      if (g.expiresAt === null || g.expiresAt.getTime() <= now.getTime())
        return [];
      return [
        {
          grantId: g.id,
          providerId: accountWrite.scopeOf(g).providerId,
          reason: g.reason,
          expiresAt: g.expiresAt.toISOString(),
          writes: g.writes,
        },
      ];
    }),
  };
}
