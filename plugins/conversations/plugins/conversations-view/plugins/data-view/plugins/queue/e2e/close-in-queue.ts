/**
 * A row moving in the Queue is drawn once, and the list never crashes
 * (report-1797369717-ocsq8d) — a conversation crossing between the Queue's
 * two reads (closing: live → Done, resuming: Done → live), and a supervisor
 * forked (its group's row changes key and section, its supervised rows
 * attached beneath it):
 *
 * 1. seeds ranked conversations on tasks of their own (created before the
 *    fork, so this worktree's reconciler leaves them alone): `closing`
 *    working, `resuming` done a few minutes ago, `supervisor` waiting and
 *    `supervised` waiting on a task `supervisor`'s task manages (drawn
 *    beneath it);
 * 2. replays main's 2026-12-30 22:43 crash in a hidden tab: the Queue section
 *    folds shut with animation frames held (a hidden tab runs none, so the
 *    fold never ends and its last rows stay drawn), then the supervisor
 *    starts working — its group moves to Working, drawn there alone;
 * 3. replays main's 2026-12-17 22:49 fork with the Queue's head on screen:
 *    a second conversation of `supervisor`'s task, starting, newest — the
 *    group moves to Working under the new conversation's key while its old
 *    row folds out of the Queue;
 * 4. replays main's 2026-12-15 22:02 sequence with Done's head on screen:
 *    `closing` closes into Done, `resuming` resumes, then closes again —
 *    each move's two reads land apart, so a row leaves one section a commit
 *    before it reaches the other;
 * 5. samples every 50 ms whether the sidebar draws any focus key twice and
 *    whether it fell to its crash fallback, catches the focus-group assert
 *    itself from the console, and checks each row really moved.
 *
 * Seeds are deleted at the end (also on failure). Refuses main.
 *
 *   ./equin run plugins/conversations/plugins/conversations-view/plugins/data-view/plugins/queue/e2e/close-in-queue.ts
 */
import type { Page } from "playwright";
import { randomBytes } from "node:crypto";
import {
  arg,
  boot,
  onBeforeFinish,
  openDeployDb,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import { FALLBACK_MODEL } from "@plugins/conversations/plugins/model-provider/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out") ?? "/tmp/queue-close-in-queue";
const db = openDeployDb();

// Real id shapes (rows render through the id registry); deleting a task
// cascades its attempt and conversation away.
const stamp = Math.floor(Date.now() / 1000);
function seedIds(role: string) {
  const tag = randomBytes(3).toString("hex");
  return {
    taskId: `task-${stamp}-${tag}`,
    attemptId: `att-${stamp}-${tag}`,
    convId: `conv-${stamp}-${tag}`,
    title: `e2e queue ${role} ${tag}`,
  };
}
const closing = seedIds("closing");
const resuming = seedIds("resuming");
const supervisor = seedIds("supervisor");
const supervised = seedIds("supervised");
// The supervisor's fork: a second conversation of its task (its attempt).
const forkConvId = `conv-${stamp}-${randomBytes(3).toString("hex")}`;

let cleaned = false;
async function cleanup(): Promise<void> {
  if (cleaned) return;
  cleaned = true;
  await db.query(`DELETE FROM tasks WHERE id = ANY($1)`, [
    [closing.taskId, resuming.taskId, supervisor.taskId, supervised.taskId],
  ]);
  await db.close();
}
onBeforeFinish(cleanup);

async function seed(
  s: ReturnType<typeof seedIds>,
  status: "working" | "waiting" | "done",
  rank: string,
): Promise<void> {
  await db.query(
    `INSERT INTO tasks (id, cluster_id, title, title_auto, rank, mandate_ref, author_kind, created_at) VALUES ($1, $1, $2, false, $3, 'interactive', 'human', '2020-01-01')`,
    [s.taskId, s.title, `zz${rank}`],
  );
  await db.query(
    `INSERT INTO attempts (id, task_id, worktree_path, created_at) VALUES ($1, $2, $3, '2020-01-01')`,
    [s.attemptId, s.taskId, `/tmp/${s.taskId}`],
  );
  await db.query(
    `INSERT INTO conversations (id, attempt_id, title, status, runtime, model, kind, launch_cause, created_at, ended_at, status_since)
     VALUES ($1, $2, $3, $4, 'sdk', $5, 'user', 'direct', '2020-01-01',
             CASE WHEN $4 = 'done' THEN now() - interval '3 minutes' END,
             now() - interval '3 minutes')`,
    [s.convId, s.attemptId, s.title, status, FALLBACK_MODEL],
  );
  // Ranked in the Queue (no section), as every launched conversation is.
  await db.query(
    `INSERT INTO conversations_ext_queue (parent_id, rank, section) VALUES ($1, $2, NULL)`,
    [s.convId, rank],
  );
}

const SIDEBAR = '[data-ui-owner^="ConversationsSidebarDataView@"]';

/** Focus keys the sidebar list draws more than once, and whether it fell to
 *  its crash fallback. */
async function probe(
  page: Page,
): Promise<{ doubled: string[]; crashed: boolean }> {
  return page.evaluate((sidebar) => {
    const root = document.querySelector(sidebar);
    if (root === null) return { doubled: [], crashed: true };
    const seen = new Map<string, number>();
    for (const el of root.querySelectorAll<HTMLElement>("[data-focus-key]")) {
      const k = el.dataset.focusKey!;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const doubled = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
    const crashed = [...root.querySelectorAll("button")].some(
      (b) => b.textContent?.trim() === "Retry",
    );
    return { doubled, crashed };
  }, SIDEBAR);
}

/** The section a conversation's row is drawn in (the last header at or
 *  above it; a copy folding away, inert, is not it), or null when not drawn. */
async function sectionOf(page: Page, key: string): Promise<string | null> {
  return page.evaluate(
    ({ sidebar, key }) => {
      const root = document.querySelector(sidebar);
      const row = [
        ...(root?.querySelectorAll(`[data-focus-key="${key}"]`) ?? []),
      ].find((el) => el.closest("[inert]") === null);
      if (root === null || row === undefined) return null;
      const top = row.getBoundingClientRect().top;
      let section: string | null = null;
      for (const h of root.querySelectorAll<HTMLElement>(
        '[data-part="dv.group-header"]',
      ))
        if (h.getBoundingClientRect().top <= top)
          section = h.innerText.trim().split("\n")[0]!.trim();
      return section;
    },
    { sidebar: SIDEBAR, key },
  );
}

/** Press the Queue section's header (from the page: a held animation frame
 *  would hang Playwright's own click). */
async function pressQueueHeader(page: Page): Promise<void> {
  await page.evaluate((sidebar) => {
    const header = [
      ...(document
        .querySelector(sidebar)
        ?.querySelectorAll<HTMLElement>('[data-part="dv.group-header"]') ?? []),
    ].find((el) => el.innerText.trim().startsWith("Queue"));
    const trigger = header?.matches("[aria-expanded]")
      ? header
      : header?.querySelector<HTMLElement>("[aria-expanded]");
    if (!trigger) throw new Error("no Queue header to press");
    trigger.click();
  }, SIDEBAR);
}

/** Hold the page's animation frames, as a hidden tab does; `false` lets them
 *  run again, those asked for meanwhile (and not cancelled) included. */
async function holdFrames(page: Page, hold: boolean): Promise<void> {
  await page.evaluate((hold) => {
    const w = window as typeof window & { releaseFrames?: () => void };
    if (!hold) return w.releaseFrames!();
    const { requestAnimationFrame: raf, cancelAnimationFrame: caf } = w;
    const held = new Map<number, FrameRequestCallback>();
    // A frame asked for while held, let run since: its owner still cancels it
    // by the id it was given.
    const released = new Map<number, number>();
    let last = 0;
    w.requestAnimationFrame = (cb) => {
      held.set(--last, cb);
      return last;
    };
    w.cancelAnimationFrame = (id) => {
      if (!held.delete(id)) caf.call(w, released.get(id) ?? id);
    };
    w.releaseFrames = () => {
      w.requestAnimationFrame = raf;
      for (const [id, cb] of held) released.set(id, raf.call(w, cb));
      held.clear();
    };
  }, hold);
}

/** How many times the sidebar draws a row. */
async function drawnTimes(page: Page, key: string): Promise<number> {
  return page.locator(`${SIDEBAR} [data-focus-key="${key}"]`).count();
}

/** Wheel the sidebar until a section's header sits in its upper half; whether
 *  it got there. */
async function wheelTo(page: Page, section: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    const at = await page.evaluate(
      ({ sidebar, section }) => {
        const root = document.querySelector<HTMLElement>(sidebar);
        const h = [
          ...(root?.querySelectorAll<HTMLElement>(
            '[data-part="dv.group-header"]',
          ) ?? []),
        ].find((el) => el.innerText.trim().startsWith(section));
        if (root === null) return null;
        const box = root.getBoundingClientRect();
        return {
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
          top: h?.getBoundingClientRect().top ?? null,
          mid: box.top + box.height / 2,
        };
      },
      { sidebar: SIDEBAR, section },
    );
    if (at === null) return false;
    if (at.top !== null && at.top <= at.mid) return true;
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(150);
  }
  return false;
}

try {
  await seed(closing, "working", "A0");
  await seed(resuming, "done", "A1");
  await seed(supervisor, "waiting", "A2");
  await seed(supervised, "waiting", "A3");
  // `supervised`'s task is managed by `supervisor`'s: drawn beneath its row.
  await db.query(
    `INSERT INTO tasks_ext_manager (parent_id, manager_task_id) VALUES ($1, $2)`,
    [supervised.taskId, supervisor.taskId],
  );

  await withBrowser(async (h) => {
    const r = report("queue — a row moving is drawn once");
    // Tall, so the Queue's head and Working are on screen together: a row
    // off screen is not drawn at all.
    const { page } = await h.session({
      viewport: { width: 1280, height: 2000 },
    });
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" && m.text().includes("focus-group"))
        errors.push(m.text());
    });
    page.on("pageerror", (e) => {
      if (e.message.includes("focus-group")) errors.push(e.message);
    });
    await page.addInitScript(() => {
      localStorage.setItem("conversations-sidebar:active-view", "queue");
    });
    await boot(page, pathUrl(`/agents/c/${closing.convId}`), {
      marker: '[data-part="dv.group-header"]',
      timeoutMs: 120_000,
      settleMs: 800,
    });
    const seen = await waitFor(
      () => page.locator(`[data-focus-key="${closing.convId}"]`).count(),
      (n) => n > 0,
      { timeoutMs: 30_000 },
    );
    r.ok("the closing conversation shows in the Queue", seen.ok);
    const doubledSeen = new Set<string>();
    let crashed = false;
    const sample = async (ms: number) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const p = await probe(page);
        for (const k of p.doubled) doubledSeen.add(k);
        crashed ||= p.crashed;
        await page.waitForTimeout(50);
      }
    };
    const errorsAt: string[] = [];

    // Main's 2026-12-17 22:49 fork: the supervisor's group (in the Queue,
    // its supervised row attached beneath it) gains a starting conversation,
    // newest — the group moves to Working, drawn under the fork's key.
    r.ok("the Queue section is on screen", await wheelTo(page, "Queue"));
    await page.waitForTimeout(1000);
    r.ok(
      `the supervisor is in the Queue (${(await sectionOf(page, supervisor.convId)) ?? "not drawn"})`,
      (await sectionOf(page, supervisor.convId)) === "Queue",
    );
    r.ok(
      "the supervised row is drawn beneath the supervisor",
      (await sectionOf(page, supervised.convId)) === "Queue",
    );
    {
      const before = errors.length;
      const setStatus = (status: "working" | "waiting") =>
        db.query(
          `UPDATE conversations SET status = $2, status_since = now() WHERE id = $1`,
          [supervisor.convId, status],
        );
      await holdFrames(page, true);
      await pressQueueHeader(page);
      await page.waitForTimeout(500);
      // The fold is held in flight (else the step passes vacuously).
      const folding = await drawnTimes(page, supervisor.convId);
      r.ok(
        `the shut section still draws the supervisor (${folding})`,
        folding === 1,
      );
      await setStatus("working");
      await sample(3000);
      if (errors.length > before) errorsAt.push("hidden tab");
      const section = await sectionOf(page, supervisor.convId);
      r.ok(
        `after "hidden tab" the supervisor is in Working (${section ?? "not drawn"})`,
        section === "Working",
      );
      for (const s of [supervisor, supervised]) {
        const times = await drawnTimes(page, s.convId);
        r.ok(`"${s.title}" is drawn once (${times})`, times === 1);
      }
      await snap(page, OUT, "hidden-tab");
      await holdFrames(page, false);
      await setStatus("waiting");
      await pressQueueHeader(page);
      await sample(1500);
      r.ok(
        "the supervisor is back in the Queue",
        (await sectionOf(page, supervisor.convId)) === "Queue",
      );
    }
    {
      const before = errors.length;
      await db.query(
        `INSERT INTO conversations (id, attempt_id, title, status, runtime, model, kind, launch_cause, created_at, status_since)
         VALUES ($1, $2, $3, 'starting', 'sdk', $4, 'user', 'direct', now(), now())`,
        [forkConvId, supervisor.attemptId, supervisor.title, FALLBACK_MODEL],
      );
      await db.query(
        `INSERT INTO conversations_ext_queue (parent_id, rank, section) VALUES ($1, 'A2', NULL)`,
        [forkConvId],
      );
      await sample(3000);
      if (errors.length > before) errorsAt.push("fork");
      const section = await sectionOf(page, forkConvId);
      r.ok(
        `after "fork" the group is in Working (${section ?? "not drawn"})`,
        section === "Working",
      );
      r.ok(
        `after "fork" the supervised row is beneath it (${(await sectionOf(page, supervised.convId)) ?? "not drawn"})`,
        (await sectionOf(page, supervised.convId)) === "Working",
      );
    }
    await snap(page, OUT, "after-fork");

    // Done's head on screen: the closing row lands there, the resuming one
    // leaves from there (rows off screen are not drawn at all).
    // Wheeled there as a reader does: the sidebar is the scroll owner's,
    // which undoes a script's own scroll (scrollIntoView) as nobody's write.
    const doneShown = await wheelTo(page, "Done");
    r.ok("the Done section is on screen", doneShown);
    await page.waitForTimeout(1500);
    await snap(page, OUT, "before");

    // Main's 2026-12-15 22:02 sequence: one conversation closes into Done
    // above one already there, that one resumes, then closes again. Each
    // status change crosses the Queue's two reads (active / ended).
    const close = (id: string) =>
      db.query(
        `UPDATE conversations SET status = 'done', ended_at = now(), status_since = now() WHERE id = $1`,
        [id],
      );
    const resume = (id: string) =>
      db.query(
        `UPDATE conversations SET status = 'working', ended_at = NULL, status_since = now() WHERE id = $1`,
        [id],
      );
    const steps: [string, () => Promise<unknown>, string, "in" | "out"][] = [
      ["close", () => close(closing.convId), closing.convId, "in"],
      ["resume", () => resume(resuming.convId), resuming.convId, "out"],
      ["close again", () => close(resuming.convId), resuming.convId, "in"],
    ];
    for (const [name, write, id, done] of steps) {
      const before = errors.length;
      await write();
      await sample(3000);
      if (errors.length > before) errorsAt.push(name);
      // The move really happened (else every check below passes vacuously).
      const section = await sectionOf(page, id);
      r.ok(
        `after "${name}" the row is ${done === "in" ? "in" : "out of"} Done (${section ?? "not drawn"})`,
        // Out of Done, its place in Working may be off screen, not drawn.
        done === "in" ? section === "Done" : section !== "Done",
      );
    }
    await snap(page, OUT, "after");

    r.ok(
      `no row drawn twice (${[...doubledSeen].join(", ") || "none"})`,
      doubledSeen.size === 0,
    );
    r.ok("the list never crashed", !crashed);
    r.ok(`no focus-group error (${errors.length})`, errors.length === 0);
    console.log(
      `closing ${closing.convId} · resuming ${resuming.convId} · supervisor ${supervisor.convId} → fork ${forkConvId} · crashed on: ${errorsAt.join(", ") || "nothing"}`,
    );
    for (const e of errors.slice(0, 3)) console.log(e.slice(0, 300));
  });
} finally {
  await cleanup();
}
