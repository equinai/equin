// Each declared state of a run starts from the same data.
//
// A state's app setup can write the user's durable data: a DataView's
// Properties, layout or quick filter are saved to its config the moment they
// are clicked. The harness puts those writes back at the run's start and end
// only, so before this a setup that turned fields on for one scene left them on
// for every scene measured after it — and a `--scene` run started from other
// data than a full run, so the two measured different apps under one name.
//
// So every state after the first runs after a restore of everything the run's
// earlier sessions wrote (the run's own start repair is the first one's). A
// state's setup then only has to reach its own state from the app's defaults,
// never undo what another state did.

/**
 * Run `run` on each state in order, restoring the run's writes before every
 * state but the first. Every state's sessions must be closed when its `run`
 * settles (`restore` throws otherwise).
 */
export async function runEachFromBaseline<S, O>(
  states: readonly S[],
  restore: () => Promise<void>,
  run: (state: S) => Promise<O>,
): Promise<O[]> {
  const out: O[] = [];
  for (const [i, state] of states.entries()) {
    if (i > 0) await restore();
    out.push(await run(state));
  }
  return out;
}
