/**
 * What a grouped DataView pays to mount, measured on the `data-view/many-groups`
 * exhibit (2,990 cards in 784 nested tag sections — a large Flashcards deck's
 * All cards pane): a switch between its two grouped views (list → gallery →
 * list) remounts every section. Per switch it prints the time from the click
 * to the next frame, the long tasks it ran (> 50 ms), and how many section
 * bodies (`dv.group`) and elements the surface holds afterwards.
 *
 * `--profile <prefix>` also records a CPU profile of each switch
 * (`<prefix>-<n>.cpuprofile`, DevTools → Performance → Load) and prints the
 * functions with the most self time.
 *
 *   ./equin run plugins/primitives/plugins/data-view/e2e/many-groups-mount.ts \
 *     [--rounds 3] [--profile "$EQUIN_SCRATCH/mg"]
 */
import { writeFileSync } from "node:fs";
import type { CDPSession, Page } from "playwright";
import {
  arg,
  boot,
  numArg,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: false,
  run: {
    manual: ["timing"],
    why: "A main-thread timing of a mount: its numbers mean something only on a quiet host, read by a person.",
  },
} satisfies E2eScript;

const ROUNDS = numArg("rounds", 3);
const PROFILE = arg("profile");
const KEY = "primitives.data-view.exhibit.many-groups";
const PATH = `/debug/exhibit-stage/data-view/many-groups;width=1280;view.${KEY}=list`;
const GROUP = '[data-part="dv.group"]';

type PerfWindow = Window & { __longTasks?: { start: number; dur: number }[] };

interface Switch {
  to: string;
  frameMs: number;
  longTasks: number[];
  groups: number;
  elements: number;
}

/** Click a view chip and time it to the next frame after the commit. */
async function switchTo(page: Page, name: string): Promise<Switch> {
  const frameMs = await page.evaluate(async (name) => {
    (window as PerfWindow).__longTasks = [];
    const chip = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-part="dv.view-chip"], [data-part="dv.view-chip-active"]',
      ),
    ].find((el) => el.textContent?.trim().startsWith(name));
    if (!chip) throw new Error(`no view chip "${name}"`);
    const t0 = performance.now();
    chip.click();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, 0)),
    );
    return performance.now() - t0;
  }, name);
  await page.waitForTimeout(2500);
  const after = await page.evaluate((GROUP) => {
    const root =
      document.querySelector('[data-part="dv.toolbar"]')?.closest("main") ??
      document.body;
    return {
      longTasks: ((window as PerfWindow).__longTasks ?? []).map((t) =>
        Math.round(t.dur),
      ),
      groups: document.querySelectorAll(GROUP).length,
      elements: root.querySelectorAll("*").length,
    };
  }, GROUP);
  return { to: name, frameMs: Math.round(frameMs), ...after };
}

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
}

function topSelf(profile: {
  nodes: ProfileNode[];
  samples: number[];
  timeDeltas: number[];
}): string[] {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  profile.samples.forEach((id, i) => {
    const n = byId.get(id)!;
    const file = n.callFrame.url.split("/").pop() ?? "";
    const key = `${n.callFrame.functionName || "(anon)"} ${file}:${n.callFrame.lineNumber}`;
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  });
  return [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([k, ms]) => `${ms.toFixed(1).padStart(8)} ms  ${k}`);
}

await withBrowser(async (h) => {
  const r = report("A grouped DataView of 784 sections: mount cost");
  const { page } = await h.session({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    const w = window as PerfWindow;
    w.__longTasks = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        w.__longTasks!.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask" });
  });
  await boot(page, pathUrl(PATH), { marker: "[data-row-key]", settleMs: 2500 });
  const cdp: CDPSession | null = PROFILE
    ? await page.context().newCDPSession(page)
    : null;
  if (cdp) await cdp.send("Profiler.enable");

  const switches: Switch[] = [];
  let n = 0;
  for (let i = 0; i < ROUNDS; i++) {
    for (const name of ["Gallery", "List"]) {
      if (cdp) await cdp.send("Profiler.start");
      const s = await switchTo(page, name);
      if (cdp) {
        const { profile } = await cdp.send("Profiler.stop");
        const file = `${PROFILE}-${n}.cpuprofile`;
        writeFileSync(file, JSON.stringify(profile));
        console.log(`\nprofile ${file} (→ ${name}):`);
        for (const line of topSelf(profile as never)) console.log(line);
      }
      n++;
      switches.push(s);
      const total = s.longTasks.reduce((a, b) => a + b, 0);
      console.log(
        `→ ${s.to.padEnd(8)} click→frame ${String(s.frameMs).padStart(5)} ms · long tasks ${total} ms [${s.longTasks.join(", ")}] · ${s.groups} dv.group · ${s.elements} elements`,
      );
    }
  }
  r.ok(
    "every switch drew the grouped surface",
    switches.every((s) => s.groups > 0),
    switches.map((s) => s.groups).join(", "),
  );
  await r.finish();
});
