/**
 * The activity panel and the sidebar chip read what an op is WAITING on and how
 * far it got, live, off the op log (plans:
 * research/2026-09-29-global-unified-op-status.md, "Verification", and
 * research/2026-12-22-global-activity-tree-live-op-phases.md).
 *
 * A synthetic op (`../scripts/synthetic-op.ts`, a real process driving the real
 * writers) runs in THIS checkout's namespace on branch `e2e-synthetic`:
 *
 *  1. flocked marker + `requested` + `wait-start duress-valve`
 *     (reason "cluster-onset: loadRatio", cycle 2) → the panel's head reads
 *     "Waiting to build", "held: host under duress …", the row's tooltip names
 *     the requeue, and the conversation's sidebar chip is the hourglass;
 *  2. `wait-end` + `granted` → the head reads "Building", no hourglass;
 *  3. `completed` → the synthetic build leaves the panel, and its row is in the
 *     history (the op detail pane, `opsHistory`) as Success;
 *  4. kill variant: a second synthetic op is SIGKILLed while parked, with no
 *     terminal. Only main's reconciler appends the interrupted close, so this
 *     step asserts it (within ~35 s) only with `--main-reconciles` — i.e. once
 *     main runs the op-store code. Without the flag it says so and SKIPS the
 *     assertion, then closes the dead op itself through the helper's
 *     reconciler stand-in so no dead row lingers in the banner.
 *
 *  5. a synthetic push goes through its phases (`run-push`): preparing →
 *     waiting in the push queue → rebase → checks → publish, each named by its
 *     row; then a counted check (`run-check`) reads "Checking, 29 of 41".
 *
 * The run itself is an `e2e` op in the same namespace, so the banner keeps
 * showing that one after step 3 — the check is that the synthetic BUILD is gone.
 *
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/op-status/e2e/op-status-waits.ts \
 *     --conv <a conversation whose worktree is this checkout> [--out /tmp/op-status] [--main-reconciles]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import {
  arg,
  flag,
  pathUrl,
  report,
  requireArg,
  snap,
  targetNamespace,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import {
  LIVE_TIMEOUT_MS,
  OWN_HEAD,
  closeSynthetic,
  expandBanner,
  rowTooltip,
  startSynthetic,
  waitOwn,
  type Synthetic,
} from "./synthetic";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["arguments", "stateful"],
    why: "Requires --conv in this checkout; runs synthetic ops (one SIGKILLed) against the op log.",
  },
} satisfies E2eScript;

const USAGE =
  "op-status-waits.ts --conv <conversationId> [--out <prefix>] [--main-reconciles]";
// A contended host: first paint has been seen past 60 s.
const NAV_TIMEOUT_MS = 180_000;
// The reconciler tick is 30 s; a SIGKILL leaves no filesystem event.
const RECONCILE_TIMEOUT_MS = 40_000;

const CHIP =
  '[data-contribution-id="conversations.conversation-view.op-status:op-status"]';
const HOURGLASS = '[data-icon="hourglass-empty"]';
// The sidebar row of the conversation on screen.
const ACTIVE_ROW =
  'button[aria-current="true"]:has([data-ui-owner^="ConversationItem@"])';

/**
 * Bring the active row on screen with the wheel, as a person would: the
 * sidebar's virtual list does not follow `scrollIntoViewIfNeeded`.
 */
async function wheelToActiveRow(page: Page): Promise<boolean> {
  const row = page.locator(ACTIVE_ROW).first();
  const height = page.viewportSize()?.height ?? 0;
  const inView = async () => {
    const box = await row.boundingBox();
    if (box === null) return { seen: false, off: 0 };
    // Clear of the sidebar's own header and footer.
    const off = box.y - height / 2;
    return { seen: Math.abs(off) < height / 4, off };
  };
  const list = await page
    .locator('[data-ui-owner^="ConversationItem@"]')
    .first()
    .boundingBox();
  if (list === null) return false;
  await page.mouse.move(list.x + 20, height / 2);
  const done = await waitFor(
    async () => {
      const at = await inView();
      if (!at.seen) await page.mouse.wheel(0, at.off);
      return at.seen;
    },
    (seen) => seen,
    { timeoutMs: LIVE_TIMEOUT_MS },
  );
  await page.mouse.move(height, 0);
  return done.ok;
}

async function detailText(page: Page, opId: string): Promise<string> {
  await page.goto(pathUrl(`/debug/profiling/op-profile/${opId}`), {
    timeout: NAV_TIMEOUT_MS,
    waitUntil: "domcontentloaded",
  });
  const settled = await waitFor(
    () => page.locator("body").innerText(),
    (t) => t.includes("e2e-synthetic") || t.includes("Op not found"),
    { timeoutMs: LIVE_TIMEOUT_MS },
  );
  return settled.value;
}

await withBrowser(async (h) => {
  const r = report("op-status: waits in the banner and chip");
  const convId = requireArg("conv", USAGE);
  const out = arg("out") ?? "/tmp/op-status-waits";
  const mainReconciles = flag("main-reconciles");
  const slug = targetNamespace();
  const dir = mkdtempSync(join(tmpdir(), "op-status-e2e-"));
  // Every op started, so the cleanup closes each whatever became of it (a
  // crashed or killed helper leaves its op in flight; closing a closed op is a
  // no-op).
  const started: Synthetic[] = [];

  const { page } = await h.session({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(NAV_TIMEOUT_MS);
  const openConversation = async () => {
    await page.goto(pathUrl(`/agents/c/${convId}`), {
      timeout: NAV_TIMEOUT_MS,
      waitUntil: "domcontentloaded",
    });
    await page.locator(ACTIVE_ROW).first().waitFor({ state: "visible" });
  };

  try {
    await openConversation();
    r.note(`namespace ${slug}, conversation ${convId}`);

    // ── 1. parked on the duress valve, requeue cycle 2 ───────────────────────
    const op = startSynthetic(dir, slug, "main");
    started.push(op);
    r.ok(
      "synthetic op published marker + requested + wait-start",
      await op.step(0),
    );
    r.note(`synthetic op ${op.opId}`);
    const held = await waitOwn(
      page,
      op.opId,
      (t) => t.includes("Waiting to build") && t.includes("host under duress"),
    );
    r.ok(
      "head: Waiting to build, held: host under duress",
      held.ok,
      `banner text: ${JSON.stringify(held.value)}`,
    );
    r.ok(
      "head names the trip reason",
      held.value.includes("(cluster-onset: loadRatio)"),
      `banner text: ${JSON.stringify(held.value)}`,
    );
    await expandBanner(page);
    const { current: tooltip } = await rowTooltip(page, op.opId, (t) =>
      t.current.includes("host under duress"),
    );
    r.ok(
      "row tooltip: the reason, with its requeue",
      tooltip.includes("requeue #2"),
      `tooltip: ${JSON.stringify(tooltip)}`,
    );
    await page.mouse.move(0, 0);
    // A sidebar row reads nothing of its own while it is scrolled out of view.
    r.ok("the active sidebar row is on screen", await wheelToActiveRow(page));
    const chipHourglass = await waitFor(
      () => page.locator(`${ACTIVE_ROW} ${CHIP} ${HOURGLASS}`).count(),
      (n) => n === 1,
      { timeoutMs: LIVE_TIMEOUT_MS },
    );
    r.ok(
      "sidebar chip of this conversation is the hourglass",
      chipHourglass.ok,
      `hourglass icons in the active row's chip: ${chipHourglass.value}`,
    );
    await snap(page, out, "1-waiting");

    // ── 2. granted: working ──────────────────────────────────────────────────
    op.advance(1);
    r.ok("synthetic op appended wait-end + granted", await op.step(1));
    const working = await waitOwn(page, op.opId, (t) => t.includes("Building"));
    r.ok(
      "head: Building",
      working.ok,
      `banner text: ${JSON.stringify(working.value)}`,
    );
    r.ok(
      "banner no longer says held",
      !working.value.includes("host under duress"),
      `banner text: ${JSON.stringify(working.value)}`,
    );
    const noHourglass = await waitFor(
      () => page.locator(`${ACTIVE_ROW} ${CHIP} ${HOURGLASS}`).count(),
      (n) => n === 0,
      { timeoutMs: LIVE_TIMEOUT_MS },
    );
    r.ok("chip: no hourglass while working", noHourglass.ok);
    await snap(page, out, "2-working");

    // ── 3. completed: gone from the banner, present in the history ───────────
    op.advance(2);
    r.ok("synthetic op appended completed and released", await op.step(2));
    await op.exited;
    const gone = await waitOwn(page, op.opId, (t) => !t.includes("Building"));
    r.ok(
      "banner: the synthetic build is gone",
      gone.ok,
      `banner text: ${JSON.stringify(gone.value)}`,
    );
    await snap(page, out, "3-completed");
    const detail = await detailText(page, op.opId);
    r.ok(
      "history: the op's row is there, closed as Success",
      detail.includes("e2e-synthetic") && detail.includes("Success"),
      `detail pane: ${JSON.stringify(detail.slice(0, 400))}`,
    );
    await snap(page, out, "3-history");

    // ── 4. kill variant: no terminal, the marker's lock dies with it ─────────
    await openConversation();
    const victim = startSynthetic(dir, slug, "kill");
    started.push(victim);
    r.ok("victim op parked", await victim.step(0));
    const victimHeld = await waitOwn(page, victim.opId, (t) =>
      t.includes("host under duress"),
    );
    r.ok("banner shows the victim parked", victimHeld.ok);
    victim.kill();
    await victim.exited;
    r.note(`victim ${victim.opId} SIGKILLed with no terminal`);
    if (mainReconciles) {
      const closed = await waitOwn(
        page,
        victim.opId,
        (t) => !t.includes("host under duress"),
        RECONCILE_TIMEOUT_MS,
      );
      r.ok(
        "reconciler closed the killed op within ~35 s",
        closed.ok,
        `banner text after ${closed.waitedMs} ms: ${JSON.stringify(closed.value)}`,
      );
      const killed = await detailText(page, victim.opId);
      r.ok(
        "history: the killed op is interrupted",
        killed.includes("interrupted"),
        `detail pane: ${JSON.stringify(killed.slice(0, 400))}`,
      );
      await snap(page, out, "4-interrupted");
    } else {
      r.note(
        "SKIPPED the interrupted-close assertion: only MAIN's reconciler appends " +
          "it, and main does not run the op-store code until this lands " +
          "(re-run with --main-reconciles then). Closing the dead op through the " +
          "helper's reconciler stand-in instead, so no dead row lingers.",
      );
      await closeSynthetic(victim.opId);
      const closed = await waitOwn(
        page,
        victim.opId,
        (t) => !t.includes("host under duress"),
      );
      r.ok(
        "stand-in close reaches the banner",
        closed.ok,
        `banner text: ${JSON.stringify(closed.value)}`,
      );
      const killed = await detailText(page, victim.opId);
      r.ok(
        "history: the stand-in close is interrupted",
        killed.includes("interrupted"),
        `detail pane: ${JSON.stringify(killed.slice(0, 400))}`,
      );
      await snap(page, out, "4-interrupted");
    }

    // ── 5. a push through its phases, then a counted check ───────────────────
    await openConversation();
    const push = startSynthetic(dir, slug, "push", "run-push");
    started.push(push);
    r.ok("synthetic push preparing", await push.step(0));
    await waitOwn(page, push.opId, (t) => t.includes("Preparing to push"));
    await expandBanner(page);
    // Each step reaches the page that is already open: its row, the head and
    // the row's tooltip all move without a reload.
    await page.evaluate(() => {
      document.documentElement.dataset.e2eSamePage = "";
    });
    const pushStates: [
      step: number,
      says: string,
      head: RegExp,
      tip: string,
    ][] = [
      [0, "Preparing", /Preparing to push/, "Prepare"],
      [1, "in line", /Next to land|in line to land/, "Wait"],
      [2, "Landing, rebase", /Pushing/, "Rebase"],
      [3, "Landing, checks", /Pushing/, "29 of 41 checks"],
      [4, "Landing, publish", /Pushing/, "Publish"],
    ];
    for (const [step, says, head, tip] of pushStates) {
      push.advance(step);
      await push.step(step);
      const shown = await waitOwn(page, push.opId, (t) => t.includes(says));
      r.ok(
        `push at step ${step}: "${says}"`,
        shown.ok,
        `banner text: ${JSON.stringify(shown.value)}`,
      );
      const headText = await page.locator(OWN_HEAD).innerText();
      r.ok(
        `push at step ${step}: the head says ${head.source}`,
        head.test(headText),
        `head: ${JSON.stringify(headText)}`,
      );
      const told = await rowTooltip(page, push.opId, (t) =>
        t.current.includes(tip),
      );
      r.ok(
        `push at step ${step}: its tooltip's current step tells "${tip}"`,
        told.current !== "",
      );
      r.note(`tooltip: ${JSON.stringify(told.all)}`);
      await snap(page, out, `5-push-${step}`);
      await page.mouse.move(0, 0);
    }
    r.ok(
      "all of it on one page, never reloaded",
      await page.evaluate(
        () => document.documentElement.dataset.e2eSamePage === "",
      ),
    );
    push.advance(5);
    await push.exited;

    const check = startSynthetic(dir, slug, "check", "run-check");
    started.push(check);
    r.ok("synthetic check waiting", await check.step(0));
    const checkWaits = await waitOwn(page, check.opId, (t) =>
      t.includes("Waiting to check"),
    );
    r.ok("check: Waiting to check", checkWaits.ok);
    check.advance(1);
    await check.step(1);
    const counted = await waitOwn(page, check.opId, (t) =>
      t.includes("Checking, 29 of 41"),
    );
    r.ok(
      "check: Checking, 29 of 41",
      counted.ok,
      `banner text: ${JSON.stringify(counted.value)}`,
    );
    await snap(page, out, "5-check");
    check.advance(2);
    await check.exited;
  } finally {
    // Never leave a synthetic op parked (or its row open) behind a failure.
    for (const s of started) {
      s.kill(); // a no-op on an exited helper
      await s.exited;
      await closeSynthetic(s.opId);
    }
    rmSync(dir, { recursive: true, force: true });
  }
  await r.finish();
});
