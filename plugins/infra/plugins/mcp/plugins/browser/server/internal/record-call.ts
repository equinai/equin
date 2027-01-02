import { browserRecordingsDir } from "@plugins/debug/plugins/browser-recordings/data-dirs";
import { openRecording } from "@plugins/debug/plugins/browser-recordings/plugins/writer/core";
import { DEFERRED_ATTR } from "@plugins/primitives/plugins/dom/plugins/in-view/core";
import type {
  HostCall,
  HostCallBody,
  HostCallStep,
  HostToolResult,
} from "../../shared/protocol";
import { callHostTool } from "./host-client";

/**
 * A page-changing call, recorded under its tool call: a one-step recording
 * whose frame is the tab's viewport once the page settled after the call
 * (loaded, painted, nothing loading on it, at most {@link SETTLE_CAP_MS}
 * later), so the conversation shows what the agent's action led to.
 *
 * The call runs as three host calls in one run ({@link recordingCalls}): the
 * call, the settle script, the screenshot — so the frame is taken while the
 * run goes on in the host, never inside a backend's request. The frame is
 * taken through the host's own tools, not by host code of its own: the host is
 * shared by every checkout and only main replaces it, so a capture living
 * there would ship only once merged and restart every agent's tabs on the way.
 * {@link recordedAnswer} writes the recording once the run ended.
 */
export function recordingCalls(call: HostCall): HostCall[] {
  const tab = tabArg(call.args);
  return [
    call,
    // Film what the call led to, not the instant it returned: a navigate
    // returns once the document loaded, before the app has its data.
    { tool: "browser_javascript", args: { tab, code: SETTLE_SCRIPT } },
    { tool: "browser_screenshot", args: { tab } },
  ];
}

/**
 * Write the recording of a recorded call's run under `toolUseId` (the call
 * that answers it) and answer the call. A failed call is recorded too (its
 * frame is what the failure left), then thrown. A recording that fails never
 * fails the call — the action already happened, and an agent told it failed
 * would repeat it — but it is said in the result, never dropped.
 */
export async function recordedAnswer(
  steps: readonly HostCallStep[],
  call: { tool: string; args: unknown; startedAt: Date },
  toolUseId: string,
): Promise<HostToolResult> {
  const [outcome, settled, shot] = steps;
  if (outcome === undefined || settled === undefined || shot === undefined)
    throw new Error(
      `a recorded ${call.tool} run answered ${steps.length} steps, not 3`,
    );
  const recorded = await (async () => {
    if (!settled.ok) throw new Error(settled.error);
    if (!shot.ok) throw new Error(shot.error);
    const image = shot.result.content.find((c) => c.type === "image");
    if (image === undefined)
      throw new Error("browser_screenshot answered without an image");
    const recording = openRecording({
      root: browserRecordingsDir.path,
      toolUseId,
      source: { kind: "mcp", tool: call.tool },
      name: call.tool,
      startedAt: call.startedAt,
    });
    const frame = await recording.frame(
      Buffer.from(image.data, "base64"),
      "png",
    );
    await recording.close([
      {
        title: stepTitle(call.tool, call.args),
        startMs: 0,
        durationMs: outcome.durationMs,
        ...(outcome.ok ? {} : { error: outcome.error }),
        frame,
      },
    ]);
  })().then(
    () => null,
    (err: unknown) => errorMessage(err),
  );

  if (!outcome.ok) throw new Error(outcome.error);
  if (recorded === null) return outcome.result;
  return {
    content: [
      ...outcome.result.content,
      { type: "text", text: `(The call's recording failed: ${recorded})` },
    ],
  };
}

/**
 * Run `calls` one after the other through `/call`, inside this request — for a
 * host that predates call runs (`HostPredatesCallRunsError`), until main
 * replaces it. Each to its own outcome, as a run's steps.
 */
export async function callStepsInRequest(
  body: Omit<HostCallBody, "tool" | "args">,
  calls: readonly HostCall[],
): Promise<HostCallStep[]> {
  const steps: HostCallStep[] = [];
  for (const call of calls) {
    const t0 = performance.now();
    const step = await callHostTool({ ...body, ...call }).then(
      (result): HostCallStep => ({
        ok: true,
        result,
        durationMs: Math.round(performance.now() - t0),
      }),
      (err: unknown): HostCallStep => {
        if (!(err instanceof Error)) throw err;
        return {
          ok: false,
          error: err.message,
          durationMs: Math.round(performance.now() - t0),
        };
      },
    );
    steps.push(step);
  }
  return steps;
}

/** How long nothing may be loading before the page counts as settled. */
const QUIET_MS = 400;
/** The longest a recording delays the call's answer waiting for the page. */
const SETTLE_CAP_MS = 5_000;

/**
 * Run in the page (a `browser_javascript` body): resolves once the document
 * has loaded and painted its first content, its fonts are ready and no region
 * has been `aria-busy` (the `Loading` primitive's mark), and no deferred part
 * (`DEFERRED_ATTR`: drawn once on screen) on screen, for {@link QUIET_MS} —
 * or at the cap, filming whatever is there. Push-based: a MutationObserver re-arms the quiet window;
 * the timers are deadlines, not polls. Every wait is under the cap.
 */
const SETTLE_SCRIPT = `
  const start = performance.now();
  const left = () => Math.max(0, ${SETTLE_CAP_MS} - (performance.now() - start));
  const within = (p) => Promise.race([p, new Promise((r) => setTimeout(r, left()))]);
  if (document.readyState !== "complete")
    await within(new Promise((r) => addEventListener("load", r, { once: true })));
  // A single-page app's document loads blank: nothing is on screen until it
  // paints its first text or image (the standard first-contentful-paint).
  if (performance.getEntriesByName("first-contentful-paint").length === 0)
    await within(new Promise((r) => {
      const po = new PerformanceObserver((list) => {
        if (list.getEntriesByName("first-contentful-paint").length > 0) { po.disconnect(); r(); }
      });
      po.observe({ type: "paint", buffered: true });
    }));
  await within(document.fonts.ready);
  const deferredOnScreen = new Set();
  const busy = () => {
    for (const el of deferredOnScreen)
      if (!el.isConnected || !el.hasAttribute("${DEFERRED_ATTR}")) deferredOnScreen.delete(el);
    return deferredOnScreen.size > 0 || document.querySelector('[aria-busy="true"]') !== null;
  };
  await new Promise((resolve) => {
    let quiet = null;
    const done = () => { observer.disconnect(); sight.disconnect(); clearTimeout(quiet); clearTimeout(cap); resolve(); };
    const arm = () => {
      clearTimeout(quiet);
      quiet = busy() ? null : setTimeout(done, ${QUIET_MS});
    };
    // Clipped by their scrollers, as the app's own observer sees them.
    const sight = new IntersectionObserver((entries) => {
      for (const e of entries)
        if (e.isIntersecting) deferredOnScreen.add(e.target);
        else deferredOnScreen.delete(e.target);
      arm();
    });
    // Observing one already observed does nothing.
    const watchDeferred = () => {
      for (const el of document.querySelectorAll("[${DEFERRED_ATTR}]")) sight.observe(el);
    };
    const observer = new MutationObserver(() => { watchDeferred(); arm(); });
    observer.observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, attributeFilter: ["aria-busy", "${DEFERRED_ATTR}"],
    });
    const cap = setTimeout(done, left());
    watchDeferred();
    arm();
  });
  // A page that never paints (a download's empty popup) never runs a frame.
  await within(new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
`;

/** The tab the call acted on: the one it named, else the last one used. */
function tabArg(args: unknown): string | undefined {
  const tab = (args as { tab?: unknown } | null)?.tab;
  return typeof tab === "string" ? tab : undefined;
}

/** `act click e12`, `navigate /agents` — the call in a line. */
function stepTitle(tool: string, args: unknown): string {
  const parts = Object.entries((args ?? {}) as Record<string, unknown>)
    .filter(([key, value]) => key !== "tab" && value !== undefined)
    .map(([, value]) =>
      typeof value === "string" ? value : JSON.stringify(value),
    );
  const title = [tool.replace(/^browser_/, ""), ...parts].join(" ");
  return title.length > 160 ? `${title.slice(0, 159)}…` : title;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
