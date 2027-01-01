import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import {
  accountWindowsChanged,
  approveGrant,
  closeGrant,
  denyGrant,
} from "../core";
import {
  handleApproveGrant,
  handleCloseGrant,
  handleDenyGrant,
} from "./internal/handlers";
import { tellAfterTurnJob } from "./internal/tell-job";
import { forkExclusions } from "./internal/fork";
import {
  accountWindowsHereServed,
  handleAccountWindowsChanged,
} from "./internal/account-windows-here";

export { finishOnce, wakeAfterTurn } from "./internal/tell-job";
export type { OnceEnd } from "./internal/tell-job";

export default {
  description:
    "Main's write gate, desktop-only half — answering an agent's request: POST …/grants/:grantId/approve checks the statement and its proof (a passkey's signature, or a click for a permission a click approves), opens the window and types its token into the conversation that asked (closed again when it cannot be reached), and enqueues its expiry — a permission the launcher applies (atNextStart) is told by the privileged-access.tell-after-turn job once the agent's turn ends, since that turn is what restarts it; \"Always allow\" closes the request and tells the agent the same way; a permission good for one act (lifetime `once`) starts that act instead, and its end (`finishOnce`) closes the grant with what came of it and tells the agent the same way; …/deny and …/close tell the agent. Only the user's own browser may call them. Serves privileged-access.account-windows (this checkout's open account windows, read from main, re-pushed on main's POST …/account-windows/changed) for the live-writes banner — desktop-only, so the in-browser demo host answers it unavailable. Leaves all of its tables out of worktree forks: they are main's own.",
  // Main-only tables, left out of every worktree fork (forking is the computer's).
  contributions: [...forkExclusions, ...accountWindowsHereServed.declare],
  register: [tellAfterTurnJob],
  httpRoutes: {
    [approveGrant.route]: handleApproveGrant,
    [denyGrant.route]: handleDenyGrant,
    [closeGrant.route]: handleCloseGrant,
    [accountWindowsChanged.route]: handleAccountWindowsChanged,
  },
} satisfies MachinePluginDefinition;
