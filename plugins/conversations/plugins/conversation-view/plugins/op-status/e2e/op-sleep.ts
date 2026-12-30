/**
 * An op the machine slept through reads as asleep — never as work — on the
 * op-status banner and the op detail (plan:
 * research/2026-10-08-global-op-sleep-accounting.md, "Verification" 3).
 *
 * A synthetic op (`../scripts/synthetic-op.ts run-asleep`) writes a build in
 * THIS checkout's namespace whose events carry sleep stamps from a fake boot:
 * requested ~2h10 ago, granted a minute later, then a 2 h nap (woken 5 min
 * before its next event), then parked on the host grant for the last 30 s.
 *
 *  1. In flight: the panel's row tooltip for the build lists "Asleep 2:00:00",
 *     and nothing it says the build did or waited comes near that.
 *  2. Completed: the op detail at /debug/profiling/op-profile/<opId> shows the
 *     Asleep stat (2h 0m), Work far below the total, and one hatched overlay
 *     titled "Asleep 2h 0m" (exact: the wake fell inside the gap).
 *
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/op-status/e2e/op-sleep.ts \
 *     --conv <a conversation whose worktree is this checkout> [--out /tmp/op-sleep]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  arg,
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
    why: "Requires --conv in this checkout; writes a synthetic op into the op log.",
  },
} satisfies E2eScript;

const USAGE = "op-sleep.ts --conv <conversationId> [--out <prefix>]";
// A contended host: first paint has been seen past 60 s.
const NAV_TIMEOUT_MS = 180_000;
const ASLEEP_MS = 2 * 60 * 60_000;
// The panel's own spelling (banner) and formatDuration (op detail) of ASLEEP_MS.
const ASLEEP_CLOCK = "2h 00m 00s";
const ASLEEP_DURATION = "2h 0m";
// The op was up ~10 min around its nap; a phase anywhere near 2 h means the nap
// was counted in it.
const MAX_AWAKE_S = 15 * 60;

const ACTIVE_ROW =
  'button[aria-current="true"]:has([data-ui-owner^="ConversationItem@"])';
/** `45s` / `7m 13s` / `1h 05m 09s` → seconds; NaN when it is not one. */
function clockSeconds(clock: string): number {
  const m = /^(?:(\d+)h )?(?:(\d+)m )?(\d+)s$/.exec(clock);
  if (m === null) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]);
}

await withBrowser(async (h) => {
  const r = report("op-status: a nap is asleep, never work");
  const convId = requireArg("conv", USAGE);
  const out = arg("out") ?? "/tmp/op-sleep";
  const slug = targetNamespace();
  const dir = mkdtempSync(join(tmpdir(), "op-sleep-e2e-"));
  const started: Synthetic[] = [];

  const { page } = await h.session({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(NAV_TIMEOUT_MS);

  try {
    await page.goto(pathUrl(`/agents/c/${convId}`), {
      timeout: NAV_TIMEOUT_MS,
      waitUntil: "domcontentloaded",
    });
    await page.locator(ACTIVE_ROW).first().waitFor({ state: "visible" });
    r.note(`namespace ${slug}, conversation ${convId}`);

    // ── 1. in flight: the tooltip tells the nap apart ────────────────
    const op = startSynthetic(dir, slug, "asleep", "run-asleep", [
      "--asleep-ms",
      String(ASLEEP_MS),
    ]);
    started.push(op);
    r.ok("synthetic asleep op written", await op.step(0));
    r.note(`synthetic op ${op.opId}`);
    const parked = await waitOwn(page, op.opId, (t) =>
      t.includes("Waiting to build"),
    );
    r.ok(
      "banner shows the build",
      parked.ok,
      `banner text: ${JSON.stringify(parked.value)}`,
    );

    await expandBanner(page);
    const { all: tooltip } = await rowTooltip(page, op.opId, (t) =>
      t.all.includes("asleep"),
    );
    // Each line is a name and its time, `~` before a usual one.
    const spent = [
      ...tooltip.matchAll(/([A-Z][A-Za-z, ]+)\s+((?:\d+h )?(?:\d+m )?\d+s)/g),
    ].map((m) => ({ label: m[1]!, clock: m[2]! }));
    r.ok(
      `tooltip: Asleep ${ASLEEP_CLOCK}`,
      spent.some((s) => s.label.includes("asleep") && s.clock === ASLEEP_CLOCK),
      `tooltip: ${JSON.stringify(tooltip)}`,
    );
    const awake = spent.filter((s) => !s.label.includes("asleep"));
    r.ok(
      `tooltip: every other time under ${MAX_AWAKE_S / 60} min (the nap is in none)`,
      awake.length > 0 &&
        awake.every((s) => clockSeconds(s.clock) < MAX_AWAKE_S),
      `tooltip: ${JSON.stringify(tooltip)}`,
    );
    await page.mouse.move(0, 0);
    await snap(page, out, "1-in-flight");

    // ── 2. completed: the op detail's Asleep stat and hatched overlay ────────
    op.advance(1);
    r.ok("synthetic op completed and released", await op.step(1));
    await op.exited;
    await page.goto(pathUrl(`/debug/profiling/op-profile/${op.opId}`), {
      timeout: NAV_TIMEOUT_MS,
      waitUntil: "domcontentloaded",
    });
    // Scoped to the op detail itself: the Profiling pane beside it draws its own
    // Gantts (the same op, hatched, included) and span details.
    // Every element the view draws carries its owner; the first is its root.
    const pane = page.locator('[data-ui-owner^="OpDetailView@"]').first();
    const detail = await waitFor(
      async () => ((await pane.count()) > 0 ? await pane.innerText() : ""),
      (t) => t.includes("e2e-synthetic") && t.includes("Success"),
      { timeoutMs: LIVE_TIMEOUT_MS },
    );
    r.ok(
      "detail: the op closed as Success",
      detail.ok,
      `detail pane: ${JSON.stringify(detail.value.slice(0, 400))}`,
    );
    // Stat labels are uppercased by CSS, which innerText reflects.
    const stat = (label: string) =>
      new RegExp(`${label}\\s+([^\\n]+)`, "i").exec(detail.value)?.[1]?.trim();
    r.ok(
      `detail: Asleep stat ${ASLEEP_DURATION}`,
      stat("Asleep") === ASLEEP_DURATION,
      `Asleep stat: ${JSON.stringify(stat("Asleep"))}`,
    );
    const work = stat("Work") ?? "";
    r.ok(
      "detail: Work is minutes, not hours (the nap is not work)",
      work !== "" && !work.includes("h"),
      `Work stat: ${JSON.stringify(work)}, Total: ${JSON.stringify(stat("Total"))}`,
    );
    const overlay = pane.locator(`[title^="Asleep"]`);
    // Its own timeline comes first; "Around this op" under it draws the same
    // nap again, on the op's row among the others.
    const onTimeline = await overlay.evaluateAll((els) => {
      const around = document.evaluate(
        "//*[text()='Around this op']",
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
      ).singleNodeValue;
      return els.filter(
        (el) =>
          around === null ||
          (el.compareDocumentPosition(around) &
            Node.DOCUMENT_POSITION_FOLLOWING) !==
            0,
      ).length;
    });
    r.ok(
      "detail: one Asleep overlay on the timeline",
      onTimeline === 1,
      `overlays: ${onTimeline}`,
    );
    r.ok(
      `detail: the overlay reads "Asleep ${ASLEEP_DURATION}" (exact position)`,
      (await overlay.first().getAttribute("title")) ===
        `Asleep ${ASLEEP_DURATION}`,
      `title: ${JSON.stringify(await overlay.first().getAttribute("title"))}`,
    );
    const hatch = await overlay
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundImage);
    r.ok(
      "detail: the overlay is hatched",
      hatch.includes("repeating-linear-gradient"),
      `background-image: ${hatch}`,
    );
    await snap(page, out, "2-detail");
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
