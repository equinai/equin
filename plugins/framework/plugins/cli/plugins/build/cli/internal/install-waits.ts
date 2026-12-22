import type { WaitKind } from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import { installEventsOn } from "@plugins/installer/cli";
import {
  reportHostGrantWait,
  reportLockWait,
} from "@plugins/installer/plugins/waits/cli";

/**
 * The build profiler's `onWait`: each wait of the build (the build lock, the
 * duress gate, the host CPU grant) also reported to the install running it as
 * one of its steps (installer/core `wait` events), so the install's view of
 * "waiting for another task" cannot miss one the op log has. Who holds it, and
 * the stall rule, are installer/waits'. Outside an install: nothing.
 */
export function installWaits(): ((kind: WaitKind) => () => void) | undefined {
  if (!installEventsOn()) return undefined;
  return (kind) => {
    const on = INSTALL_WAIT_OF[kind];
    const open =
      on === "host-grant" ? reportHostGrantWait() : reportLockWait(on.heldBy);
    return () => open.end();
  };
}

/**
 * What each op-log wait is, in the install's words: the machine's build slot,
 * or a lock held by another op of the kind named.
 */
const INSTALL_WAIT_OF = {
  "build-lock": { heldBy: "build" },
  "push-mutex": { heldBy: "push" },
  "in-flight": { heldBy: "build" },
  "host-grant": "host-grant",
  // The duress gate holds a build for the machine's build slot too: to the
  // person installing, it is the same wait.
  "duress-valve": "host-grant",
} as const satisfies Record<WaitKind, { heldBy: string } | "host-grant">;
