// The Approve flow of a request for main write access, end to end in a real
// Chromium, on a worktree build: a passkey made on this build's own host
// (`*.localhost` as the WebAuthn rpId), the approval signed with it, the
// server verifying the signature.
//
//   1. seed a waiting request (privileged_grants, state requested) for a task
//      with no agent, so the token can be delivered to nobody
//   2. a virtual authenticator stands in for Touch ID (CDP WebAuthn: internal
//      transport, user verification on)
//   3. Settings → Permissions: the request's card, "Approve (sets up
//      Touch ID)": the first passkey is made and stored (trusted on first use),
//      then the statement is signed and the server opens the window — and
//      closes it at once, "Not delivered", since no agent can take the token
//   4. a second request is approved with the stored passkey (a signature, no
//      registration)
//   5. an account.write request (live writes to google from a checkout) is
//      approved the same way — its own statement kind, verified — and an open
//      one is seeded to show its card
//   6. a main.write one is seeded already open, to show the open card
//   7. a command (one act, done by equin) is read in full and approved with
//      the passkey: it really runs on this machine, once, and the card shows
//      what it printed; a second, long one is stopped from its card, and the
//      process it started ends with it
//
// The approve / bootstrap endpoints answer only the user's own browser; this
// script plays it, so it drops the automated-browser stamp from its context.
// An agent session's own browsers keep that stamp whatever a script does
// (`infra/request-origin`), so there the first Approve is refused (403): an agent
// runs this through `host.run`, which the user approves.
// Writes, so a worktree deploy only (`openDeployDb` refuses main).
//
//   ./equin run plugins/auth/plugins/privileged-access/e2e/approve-passkey.ts [--out <prefix>]

import {
  arg,
  onBeforeFinish,
  openDeployDb,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import { listProcesses } from "@plugins/packages/plugins/proc-table/core";
import { hostRunsDir } from "@plugins/auth/plugins/privileged-access/plugins/host-run/data-dirs";
import { privilegedGrantIdKind } from "../core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Needs a build with no approver passkey yet (the first Approve makes one); it seeds requests and makes a passkey, and deletes both when it ends.",
  },
} satisfies E2eScript;

const out = arg("out") ?? "/tmp/approve-passkey";
const db = openDeployDb();
const r = report("privileged-access: approve with a passkey");

async function seedGrant(
  reason: string,
  open = false,
  /** An account.write request: live writes to google from this checkout. */
  account = false,
): Promise<string> {
  const id = privilegedGrantIdKind.mint();
  const conversationId = conversationIdKind.mint();
  const taskId = taskIdKind.mint();
  // The row as `requestGrant` writes it for each permission: its words, its
  // scope and what its statement signs (the browser builds the statement
  // from the row alone).
  const checkout = "att-1796000000-e2eacc";
  const row = account
    ? {
        permission: "account.write",
        scope: { checkout, providerId: "google" },
        title: "Live writes to google",
        subject: `write live to the real google account from ${checkout} (every write that copy makes, background jobs' too, each logged)`,
        signedScope: { checkout, providerId: "google" },
      }
    : {
        permission: "main.write",
        scope: {},
        title: "Write to main",
        subject: "change main",
        signedScope: { conversationId },
      };
  // An account window carries no token: it keeps the assertion.
  const token = account ? "null" : "md5(random()::text)";
  await db.query(
    open
      ? `insert into privileged_grants (id, permission, conversation_id, task_id, reason, minutes, state, requested_at, decided_at, expires_at, approval, token_sha256, assertion, writes, last_write_at, scope, level, title, subject, signed_scope)
         values ($1, $5, $2, $3, $4, 60, 'open', now() - interval '5 minutes', now() - interval '4 minutes', now() + interval '56 minutes', 'passkey', ${token}, ${account ? "'{}'" : "null"}, 3, now() - interval '1 minute', $6::jsonb, 'signed', $7, $8, $9::jsonb)`
      : `insert into privileged_grants (id, permission, conversation_id, task_id, reason, minutes, state, requested_at, writes, scope, level, title, subject, signed_scope)
         values ($1, $5, $2, $3, $4, 60, 'requested', now(), 0, $6::jsonb, 'signed', $7, $8, $9::jsonb)`,
    [
      id,
      conversationId,
      taskId,
      reason,
      row.permission,
      JSON.stringify(row.scope),
      row.title,
      row.subject,
      JSON.stringify(row.signedScope),
    ],
  );
  return id;
}

async function grantState(id: string): Promise<{
  state: string;
  close_reason: string | null;
  approval: string | null;
}> {
  const [row] = await db.query<{
    state: string;
    close_reason: string | null;
    approval: string | null;
  }>(
    "select state, close_reason, approval from privileged_grants where id = $1",
    [id],
  );
  if (row === undefined) throw new Error(`grant ${id} is gone`);
  return row;
}

async function until<T>(
  what: string,
  poll: () => Promise<T | null>,
): Promise<T> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await poll();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

// A worktree's own records (openDeployDb refused main): clear what an earlier
// run left behind, then start as a build that never had a passkey.
async function clearRecords(): Promise<void> {
  await db.query(
    "delete from privileged_audit where event like 'approver.%' or grant_id in (select id from privileged_grants where reason like 'e2e: %')",
  );
  await db.query("delete from privileged_grants where reason like 'e2e: %'");
  await db.query("delete from privileged_approvers");
}
await clearRecords();

onBeforeFinish(async () => {
  await clearRecords();
  await db.close();
});

/** A `host.run` request, as `requestGrant` writes it. Its command writes nothing but the pid it is told to. */
async function seedCommand(reason: string, command: string): Promise<string> {
  const id = privilegedGrantIdKind.mint();
  await db.query(
    `insert into privileged_grants (id, permission, conversation_id, task_id, reason, minutes, state, requested_at, writes, scope, level, title, subject, signed_scope, uses, verbatim)
     values ($1, 'host.run', $2, $3, $4, 5, 'requested', now(), 0, $5::jsonb, 'signed', 'Run a command', 'run a command outside its sandbox, as you', $5::jsonb, 'once', $6)`,
    [
      id,
      conversationIdKind.mint(),
      taskIdKind.mint(),
      reason,
      JSON.stringify({ command, cwd: "/" }),
      `${command}\n\n(in /)`,
    ],
  );
  return id;
}

/** Whether `pid` is still listed a moment after its command was stopped. */
async function listedAfterStop(pid: number): Promise<boolean> {
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const all = listProcesses();
  if (all.kind === "unsupported") throw new Error(all.reason);
  return all.processes.some((p) => p.pid === pid && !p.zombie);
}

/** The grant's end: how it closed, and what came of it. */
async function commandEnd(
  id: string,
): Promise<{ close_reason: string; result: string } | null> {
  const [row] = await db.query<{
    state: string;
    close_reason: string;
    result: string;
  }>(
    "select state, close_reason, result from privileged_grants where id = $1",
    [id],
  );
  return row?.state === "closed" ? row : null;
}

const first = await seedGrant("e2e: rebuild the deploy secrets cache on main");

const passed = await withBrowser(async (h) => {
  const { page, context } = await h.session();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  // Play the user's own browser, which the approve / bootstrap endpoints
  // require: drop the automated-session stamp from this context's requests.
  await context.setExtraHTTPHeaders({});

  await page.goto(pathUrl("/settings/privileged-access"));
  // A request's card is its row's detail: open it.
  await page
    .getByText("e2e: rebuild the deploy secrets cache", { exact: false })
    .first()
    .click({ timeout: 30_000 });
  const approve = page.getByTestId("main-write-approve");
  await approve.first().waitFor({ state: "visible", timeout: 30_000 });
  r.ok("the waiting request's card offers Approve", true);
  await snap(page, out, "1-request-waiting");

  await approve.first().click();
  const afterFirst = await until("the first approval", async () => {
    const g = await grantState(first);
    return g.state === "requested" ? null : g;
  });
  r.eq(
    "first approval signed with the new passkey",
    afterFirst.approval,
    "passkey",
  );
  r.eq(
    "token not delivered: window closed at once",
    [afterFirst.state, afterFirst.close_reason],
    ["closed", "not-delivered"],
  );
  const approvers = await db.query<{ role: string; rp_id: string }>(
    "select role, rp_id from privileged_approvers",
  );
  r.eq(
    "one primary passkey stored",
    approvers.map((a) => a.role),
    ["primary"],
  );
  r.ok(
    "its rpId is this build's host",
    approvers[0]?.rp_id === new URL(page.url()).hostname,
    approvers[0]?.rp_id,
  );

  const second = await seedGrant(
    "e2e: second request, signed by the stored passkey",
  );
  await page.getByText("e2e: second request", { exact: false }).first().click();
  const approveAgain = page.getByRole("button", {
    name: "Approve with Touch ID",
  });
  await approveAgain.first().waitFor({ state: "visible", timeout: 20_000 });
  await approveAgain.first().click();
  const afterSecond = await until("the second approval", async () => {
    const g = await grantState(second);
    return g.state === "requested" ? null : g;
  });
  r.eq("second approval signed", afterSecond.approval, "passkey");

  // An account.write request (D16 part B): the browser signs its own
  // statement kind — checkout and account in the scope — and the server's
  // rebuild must match it byte for byte.
  const account = await seedGrant(
    "e2e: Done all on 3 Inbox threads, to see the archive reach Gmail",
    false,
    true,
  );
  await page
    .getByText("e2e: Done all on 3 Inbox threads", { exact: false })
    .first()
    .click();
  await page
    .getByText("write live to the real google account", { exact: false })
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });
  await snap(page, out, "3-account-request-waiting");
  const approveAccount = page.getByRole("button", {
    name: "Approve with Touch ID",
  });
  await approveAccount.first().waitFor({ state: "visible", timeout: 20_000 });
  await approveAccount.first().click();
  const afterAccount = await until("the account approval", async () => {
    const g = await grantState(account);
    return g.state === "requested" ? null : g;
  });
  r.eq(
    "account.write statement signed and verified (then closed: no agent to tell)",
    [afterAccount.approval, afterAccount.state, afterAccount.close_reason],
    ["passkey", "closed", "not-delivered"],
  );
  const accountOpen = await seedGrant(
    "e2e: an open account window (seeded)",
    true,
    true,
  );
  await page
    .getByText("e2e: an open account window", { exact: false })
    .first()
    .click();
  await page
    .getByTestId("main-write-close")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });
  await snap(page, out, "4-account-window-open");

  const open = await seedGrant("e2e: an open window (seeded)", true);
  await page.getByText("e2e: an open window", { exact: false }).first().click();
  await page
    .getByTestId("main-write-close")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });
  await snap(page, out, "2-window-open");

  // One act: read whole, signed, done by equin.
  const command = await seedCommand(
    "e2e: say hello from outside the sandbox",
    "echo hello-from-$((40 + 2)); exit 3",
  );
  await page
    .getByText("e2e: say hello from outside", { exact: false })
    .first()
    .click();
  const exact = page.getByTestId("grant-verbatim").first();
  await exact.waitFor({ state: "visible", timeout: 20_000 });
  r.ok(
    "the whole command is shown before Approve",
    (await exact.innerText()).includes("echo hello-from-$((40 + 2)); exit 3"),
  );
  await snap(page, out, "5-command-waiting");
  await approveAgain.first().click();
  const ran = await until("the command's end", () => commandEnd(command));
  r.eq("closed as done once", ran.close_reason, "used");
  r.ok(
    "it ran: its exit code and output are kept",
    ran.result.includes("exit code 3") && ran.result.includes("hello-from-42"),
    ran.result,
  );
  await page
    .getByTestId("grant-result")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });
  await snap(page, out, "6-command-done");

  const long = await seedCommand(
    "e2e: a long command",
    "sleep 600 & echo child=$!; wait",
  );
  await page.getByText("e2e: a long command", { exact: false }).first().click();
  await approveAgain.first().waitFor({ state: "visible", timeout: 20_000 });
  await approveAgain.first().click();
  // Exact: a request's row is a button too, named by its reason.
  const stop = page.getByRole("button", { name: "Stop it", exact: true });
  await stop.first().waitFor({ state: "visible", timeout: 20_000 });
  // Until it printed its child's pid, there is nothing to see end.
  const log = hostRunsDir.file(long, "output.log");
  const child = await until("the long command's child", async () => {
    const text = await Bun.file(log)
      .text()
      .catch((err: unknown) => {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
        throw err;
      });
    const pid = /child=(\d+)/.exec(text)?.[1];
    return pid === undefined ? null : Number(pid);
  });
  await snap(page, out, "7-command-running");
  await stop.first().click();
  const stopped = await until("the stopped command's end", () =>
    commandEnd(long),
  );
  r.eq("closed as stopped by the user", stopped.close_reason, "user");
  r.ok(
    "the agent would be told it may have done part of its work",
    stopped.result.includes("The user stopped"),
    stopped.result,
  );
  r.ok(
    "the process it started ended with it",
    !(await listedAfterStop(child)),
    String(child),
  );

  const audit = await db.query<{ event: string }>(
    "select event from privileged_audit where grant_id = any($1) order by at",
    [[first, second, account, accountOpen, open]],
  );
  r.note(`audit: ${audit.map((a) => a.event).join(", ")}`);
  return true;
});

if (!passed) r.fail("flow stopped early (see above)");
await r.finish();
