// The engraving worker: Verovio, its fonts and the reading of what it draws,
// off the page's thread. Started by `sheet-engraver.ts`; vite bundles it whole
// (Verovio's 8 MB included), so the page fetches none of it before the first
// sheet opens.
//
// Engraving is synchronous and cannot be stopped inside a step. Between steps
// the worker reads its messages, and leaves a request a newer one replaced.

import { yieldMacrotask } from "@plugins/packages/plugins/macrotask-yield/core";
import { Engraver } from "./engrave";
import type { FontUrls, FromWorker, ToWorker } from "./protocol";

interface WorkerScope {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(m: FromWorker): void;
}
const scope = globalThis as unknown as WorkerScope;

type Score = Extract<ToWorker, { type: "score" }>;
type Request = Extract<ToWorker, { type: "engrave" }>;

/** Verovio started, or why it did not: each request then answers with that. */
type Started = { ok: true; engraver: Engraver } | { ok: false; error: Error };
/** `null` before the first request, and after a failure: the next starts anew. */
let engraver: Promise<Started> | null = null;
let setup: Extract<ToWorker, { type: "start" }> | null = null;
let score: Score | null = null;
/** The newest request, until it is answered. */
let wanted: Request | null = null;
let working = false;
/** The `Score.score` Verovio holds. */
let opened: number | null = null;

async function fetchFont(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok)
    throw new Error(`[engraver] a font answered ${res.status}: ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function start(name: string, fonts: FontUrls): Promise<Started> {
  try {
    const [music, ...text] = await Promise.all(
      [fonts.music, ...fonts.text].map(fetchFont),
    );
    return {
      ok: true,
      engraver: await Engraver.start({ music: music!, text }, name),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err : new Error(String(err)),
    };
  }
}

/** Run `steps` to their end, or give up (`null`) once they are `outdated`. */
async function runUntil<T>(
  steps: Generator<void, T>,
  outdated: () => boolean,
): Promise<{ value: T } | null> {
  for (;;) {
    const step = steps.next();
    if (step.done) return { value: step.value };
    await yieldMacrotask();
    if (outdated()) return null;
  }
}

async function answer(request: Request): Promise<void> {
  if (setup === null) throw new Error("[engraver] asked before its start");
  engraver ??= start(setup.name, setup.fonts);
  const started = await engraver;
  if (!started.ok) throw started.error;
  const e = started.engraver;
  if (wanted !== request) return;
  if (opened !== request.score) {
    if (score === null || score.score !== request.score)
      throw new Error("[engraver] asked for a score it was not sent");
    opened = null;
    const { xml, transpose } = score;
    // Another width needs the same open score: only another score stops this.
    const done = await runUntil(
      e.open(xml, transpose),
      () => wanted?.score !== request.score,
    );
    if (done === null) return;
    opened = request.score;
    if (wanted !== request) return;
  }
  const sheet = await runUntil(
    e.engrave(request.width, request.hiddenStaves),
    () => wanted !== request,
  );
  if (sheet === null) return;
  wanted = null;
  scope.postMessage({ request: request.request, ok: true, sheet: sheet.value });
}

async function work(): Promise<void> {
  if (working) return;
  working = true;
  while (wanted !== null) {
    const request: Request = wanted;
    try {
      await answer(request);
    } catch (err) {
      // The request's own failure goes back to the page that asked.
      // Nothing of it is kept: a font may answer next time, and Verovio may not
      // have survived.
      engraver = null;
      opened = null;
      if (wanted === request) wanted = null;
      scope.postMessage({
        request: request.request,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  working = false;
}

scope.onmessage = (e) => {
  const m = e.data;
  switch (m.type) {
    case "start":
      setup = m;
      return;
    case "score":
      score = m;
      return;
    case "engrave":
      wanted = m;
      void work();
  }
};
