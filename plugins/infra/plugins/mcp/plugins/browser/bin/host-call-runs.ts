import type {
  HostCall,
  HostCallStep,
  HostToolResult,
} from "../shared/protocol";

/**
 * A call run's work (`POST /call-runs/start`): each call in order, each to its
 * own outcome, timed on the host. A call's own failure (an `Error`: a selector
 * that matched nothing, a script that threw) is its step's outcome and the
 * next call still runs — a recording films what a failure left. Anything else
 * thrown is a bug and fails the whole run.
 */
export async function runCallSteps(
  calls: readonly HostCall[],
  run: (call: HostCall) => Promise<HostToolResult>,
  setPhase: (phase: string) => void,
): Promise<HostCallStep[]> {
  const steps: HostCallStep[] = [];
  for (const [i, call] of calls.entries()) {
    setPhase(
      calls.length === 1
        ? `running ${call.tool}`
        : `running ${call.tool} (${i + 1} of ${calls.length})`,
    );
    const t0 = performance.now();
    try {
      const result = await run(call);
      steps.push({ ok: true, result, durationMs: elapsed(t0) });
    } catch (err) {
      if (!(err instanceof Error)) throw err;
      steps.push({ ok: false, error: err.message, durationMs: elapsed(t0) });
    }
  }
  return steps;
}

/**
 * A run's steps with `note` said in the FIRST one — the only step every
 * caller reads: a recorded call's run is the call, a settle script and a
 * screenshot, and the backend answers with the call's step alone. So what
 * the host has to say about the run as a whole (the writes its session's
 * pages landed, `landedWritesNote`) is taken once, after the last step, and
 * put there: in its result, or after its error when the call failed.
 */
export function withRunNote(
  steps: HostCallStep[],
  note: string | null,
): HostCallStep[] {
  const [first, ...rest] = steps;
  if (note === null || first === undefined) return steps;
  const noted: HostCallStep = first.ok
    ? {
        ...first,
        result: {
          ...first.result,
          content: [...first.result.content, { type: "text", text: note }],
        },
      }
    : { ...first, error: `${first.error}\n${note}` };
  return [noted, ...rest];
}

function elapsed(t0: number): number {
  return Math.round(performance.now() - t0);
}
