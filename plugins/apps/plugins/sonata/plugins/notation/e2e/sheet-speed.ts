// How heavy the printed sheet is on the page, on real pieces: the longest tasks
// while it opens, while the window changes width, and while it plays with every
// learning aid on, beside the same with none.
//
// Frames a second say how busy the machine is as much as what the sheet costs
// (an empty page was measured anywhere from 15 to 60 on a loaded one), so an
// empty page's are printed beside them, and the cost is told as processor time:
// how long each of the browser's threads ran per second of playing.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/e2e/sheet-speed.ts \
//     --no-record [--layout Scroll|Pages] [--width 1440] [--seconds 6] [--trace] \
//     <file.musicxml> [<file.musicxml> …]
//
// Files are arguments because real pieces are not ours to commit. `--no-record`
// matters: filming the page costs frames. `--trace` also prints what the page's
// main thread was doing in each phase.

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Page } from "playwright";
import {
  arg,
  describeRenderEnv,
  flag,
  numArg,
  onBeforeFinish,
  pathUrl,
  renderEnvLines,
  report,
  usage,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  AIDS_AT_FIRST,
  deleteSong,
  importMusicXml,
  openSheet,
  pauseButton,
  playButton,
  setAids,
  sheetReady,
} from "./internal/songs";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["arguments", "timing"],
    why: "Measures the MusicXML files it is given; its bounds depend on the machine.",
  },
} satisfies E2eScript;

/** The longest the page may be blocked by opening, resizing or playing. */
const MAX_BLOCK_MS = 200;

const files = process.argv.slice(2).filter((a) => /\.(musicxml|xml)$/.test(a));
if (files.length === 0) usage("sheet-speed.ts [--layout …] <file.musicxml> …");
const layoutArg = arg("layout", "Scroll");
if (layoutArg !== "Scroll" && layoutArg !== "Pages")
  usage("--layout is Scroll or Pages");
const layout: "Scroll" | "Pages" = layoutArg;
const width = numArg("width", 1440);
const seconds = numArg("seconds", 6);
const traced = flag("trace");

interface Cost {
  ms: number;
  /** Tasks over 50 ms, as the browser reports them. */
  tasks: number[];
  /** Time between two frames, sorted. */
  frames: number[];
  /** Processor time per thread, in ms. */
  threads: Record<string, number>;
}

type Recorder = Window & {
  __cost?: { tasks: number[]; frames: number[]; on: boolean };
};

interface TraceEvent {
  name: string;
  ph: string;
  pid: number;
  tid: number;
  ts: number;
  dur?: number;
  /** How long the thread really ran in it. */
  tdur?: number;
  args?: { name?: string };
}

/** The threads that draw: the page's, the two compositors', rasterizing, the GPU's. */
const THREADS = {
  CrRendererMain: "page",
  Compositor: "compositor",
  VizCompositorThread: "display",
  CrGpuMain: "gpu",
  ThreadPoolForegroundWorker: "raster",
} as const;

/** Processor time of each drawing thread, in ms. */
function threadTimes(events: readonly TraceEvent[]): Record<string, number> {
  const names = new Map<string, string>();
  for (const e of events)
    if (e.name === "thread_name" && e.args?.name !== undefined)
      names.set(`${e.pid}:${e.tid}`, e.args.name);
  const ends = new Map<string, number>();
  const out: Record<string, number> = {};
  for (const e of [...events].sort(
    (a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0),
  )) {
    const key = `${e.pid}:${e.tid}`;
    const name = Object.entries(THREADS).find(([t]) =>
      names.get(key)?.startsWith(t),
    )?.[1];
    // Outermost events only: what is inside is already counted.
    if (e.ph !== "X" || name === undefined || e.ts < (ends.get(key) ?? 0))
      continue;
    ends.set(key, e.ts + (e.dur ?? 0));
    out[name] = (out[name] ?? 0) + (e.tdur ?? 0) / 1000;
  }
  return out;
}

/** Self time per kind of work on the page's main thread, in ms, the most first. */
function breakdown(events: readonly TraceEvent[]): string {
  const mains = new Set(
    events
      .filter(
        (e) => e.name === "thread_name" && e.args?.name === "CrRendererMain",
      )
      .map((e) => `${e.pid}:${e.tid}`),
  );
  const byThread = new Map<string, TraceEvent[]>();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    if (e.ph !== "X" || !mains.has(key)) continue;
    const list = byThread.get(key) ?? [];
    byThread.set(key, list);
    list.push(e);
  }
  const busiest = [...byThread.values()].sort((a, b) => b.length - a.length)[0];
  const self = new Map<string, number>();
  const open: { end: number; name: string }[] = [];
  for (const e of (busiest ?? []).sort(
    (a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0),
  )) {
    while (open.length > 0 && open.at(-1)!.end <= e.ts) open.pop();
    const dur = e.dur ?? 0;
    const parent = open.at(-1);
    if (parent !== undefined)
      self.set(parent.name, (self.get(parent.name) ?? 0) - dur);
    self.set(e.name, (self.get(e.name) ?? 0) + dur);
    open.push({ end: e.ts + dur, name: e.name });
  }
  return [...self]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, us]) => `${name} ${Math.round(us / 1000)}`)
    .join(", ");
}

/** What `act` costs the page. */
async function costOf(page: Page, act: () => Promise<void>): Promise<Cost> {
  const events: TraceEvent[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Tracing.dataCollected", (e) =>
    events.push(...(e.value as unknown as TraceEvent[])),
  );
  await cdp.send("Tracing.start", {
    categories: traced
      ? "toplevel,devtools.timeline,disabled-by-default-devtools.timeline,v8.execute"
      : "toplevel",
    transferMode: "ReportEvents",
  });
  await page.evaluate(() => {
    const w = window as Recorder;
    const cost = (w.__cost = {
      tasks: [] as number[],
      frames: [] as number[],
      on: true,
    });
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) cost.tasks.push(e.duration);
    });
    observer.observe({ type: "longtask" });
    let last = performance.now();
    const tick = (now: number) => {
      cost.frames.push(now - last);
      last = now;
      if (cost.on) requestAnimationFrame(tick);
      else observer.disconnect();
    };
    requestAnimationFrame(tick);
  });
  const t = performance.now();
  await act();
  const ms = performance.now() - t;
  const { tasks, frames } = await page.evaluate(
    () =>
      new Promise<{ tasks: number[]; frames: number[] }>((resolve) =>
        // One more frame, so that drawing counts, and the observer hears of it.
        requestAnimationFrame(() =>
          setTimeout(() => {
            const cost = (window as Recorder).__cost!;
            cost.on = false;
            resolve({ tasks: cost.tasks, frames: cost.frames });
          }, 150),
        ),
      ),
  );
  const done = new Promise<void>((resolve) =>
    cdp.once("Tracing.tracingComplete", () => resolve()),
  );
  await cdp.send("Tracing.end");
  await done;
  await cdp.detach();
  if (traced) console.log(`    page thread, self ms: ${breakdown(events)}`);
  return {
    ms,
    tasks: tasks.sort((a, b) => b - a),
    frames: frames.slice(1).sort((a, b) => a - b),
    threads: threadTimes(events),
  };
}

const longest = (c: Cost) => Math.round(c.tasks[0] ?? 0);

function told({ ms, tasks, frames, threads }: Cost): string {
  const at = (q: number) =>
    (
      frames[Math.min(frames.length - 1, Math.floor(frames.length * q))] ?? 0
    ).toFixed(1);
  const spent = frames.reduce((sum, f) => sum + f, 0);
  return [
    `${Math.round(ms)} ms`,
    `tasks over 50 ms: ${tasks.slice(0, 6).map(Math.round).join(" ") || "none"}`,
    `${((frames.length / spent) * 1000).toFixed(1)} frames a second (median ${at(0.5)} ms, p95 ${at(0.95)}, longest ${at(1)})`,
    `processor ms: ${Object.entries(threads)
      .map(([name, t]) => `${name} ${Math.round(t)}`)
      .join(", ")}`,
  ].join("; ");
}

const every = (on: boolean) =>
  Object.fromEntries(Object.keys(AIDS_AT_FIRST).map((label) => [label, on]));

await withBrowser(async (h) => {
  const r = report(`sheet speed, ${layout}, ${width} px wide`);
  for (const file of files) {
    const name = basename(file).replace(/\.\w+$/, "");
    const { page, context } = await h.session({
      colorScheme: "dark",
      viewport: { width, height: 900 },
    });
    await page.goto("about:blank");
    console.log(
      `an empty page: ${told(await costOf(page, () => page.waitForTimeout(1500)))}`,
    );
    const song = await importMusicXml(page, readFileSync(file, "utf8"));
    onBeforeFinish(() => deleteSong(song));
    await openSheet(page, song, layout);
    console.log(renderEnvLines(await describeRenderEnv(page)).join("\n"));
    const say = (what: string, cost: Cost) =>
      console.log(`${name}, ${what}: ${told(cost)}`);

    // The whole page, the song's own reading included.
    await page.goto("about:blank");
    await page.goto(pathUrl(`/sonata/song/${song};lens=notation`));
    await sheetReady(page);
    const fromLink = await page.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const observer = new PerformanceObserver((list) => {
            observer.disconnect();
            resolve(list.getEntries().map((e) => e.duration));
          });
          observer.observe({ type: "longtask", buffered: true });
          setTimeout(() => resolve([]), 1000);
        }),
    );
    fromLink.sort((a, b) => b - a);
    console.log(
      `${name}, from a link: tasks over 50 ms: ${fromLink.slice(0, 6).map(Math.round).join(" ") || "none"}`,
    );

    // From the piano roll, so that the app's own start is not in it.
    await page.goto(pathUrl(`/sonata/song/${song};lens=piano-roll`));
    const lens = page.getByRole("radio", { name: "Notation", exact: true });
    await lens.waitFor();
    await page.waitForTimeout(3000);
    const opened = await costOf(page, async () => {
      await lens.click();
      await sheetReady(page);
    });
    say("opening", opened);

    const resize = (to: number) =>
      costOf(page, async () => {
        await page.setViewportSize({ width: to, height: 900 });
        await page.waitForTimeout(400);
        await sheetReady(page);
      });
    const narrower = await resize(width - 260);
    say("narrower", narrower);
    const wider = await resize(width);
    say("wider", wider);

    const plays: Cost[] = [];
    for (const on of [false, true]) {
      await setAids(page, every(on));
      await page.waitForTimeout(1500);
      await playButton(page).click();
      await page.waitForTimeout(1000);
      const played = await costOf(page, () =>
        page.waitForTimeout(seconds * 1000),
      );
      await pauseButton(page).click();
      say(on ? "playing, every aid" : "playing, no aid", played);
      plays.push(played);
    }
    const worst = Math.max(
      Math.round(fromLink[0] ?? 0),
      ...[opened, narrower, wider, ...plays].map(longest),
    );
    r.ok(
      `${name}: the page is never blocked ${MAX_BLOCK_MS} ms`,
      worst < MAX_BLOCK_MS,
      `longest task ${worst} ms`,
    );
    await context.close();
  }
  await r.finish();
});
