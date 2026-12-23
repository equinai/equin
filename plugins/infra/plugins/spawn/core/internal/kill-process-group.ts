import {
  GroupSignalRefusedError,
  signalProcessGroup,
} from "@plugins/packages/plugins/proc-table/core";

/**
 * Signal a child's group from where nothing can catch a throw — an exit hook,
 * a deadline's timer. A live group that refuses it is said on stderr: it
 * outlives the bound that should have ended it.
 *
 * A file of its own so `spawnCaptured` can use it without importing
 * `process-group.ts`, which lists a group through `spawnCaptured`.
 */
export function killProcessGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    signalProcessGroup(pgid, signal);
  } catch (err) {
    if (!(err instanceof GroupSignalRefusedError)) throw err;
    console.error(`[spawn] ${err.message}`);
  }
}
