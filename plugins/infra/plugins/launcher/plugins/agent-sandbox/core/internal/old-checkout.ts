import { CLI_NAME_PATTERN } from "@plugins/framework/plugins/cli/plugins/cli-name/core";

/**
 * A file every checkout whose push works with the sandbox holds, relative to
 * its root: it came with the call-deadline guard that leaves a bare
 * `./equin push` as typed (`c719ea9b55`, 2026-12-20). An older checkout's
 * guard puts `export …;` in front, so its push runs inside the sandbox.
 */
export const PUSH_READY_MARKER =
  "plugins/framework/plugins/cli/plugins/push/cli/main-writable.ts";

/**
 * A push anywhere in the call, whatever is in front of it (a `cd`, a variable,
 * `bash -c`, `then`). Broad on purpose: it is asked only in an old checkout,
 * where refusing a call that merely names a push costs a rebase that is due.
 */
const NAMES_PUSH = new RegExp(
  String.raw`\b${CLI_NAME_PATTERN}["']?(?:\s|\\\n)+push\b`,
);

/**
 * Why a push typed in a checkout without {@link PUSH_READY_MARKER} is not run,
 * or `null` for a call that names none. Refused before it starts, by the agent
 * process, which runs the launching backend's code whatever the checkout's
 * age: the oldest pushes (before `d61b5d7a37`) would publish the remote's main
 * from inside, then fail to move the local one.
 *
 * No flaw: the code that would have to refuse is the old checkout's own.
 */
export function oldCheckoutPushRefusal(command: string): string | null {
  if (!NAMES_PUSH.test(command)) return null;
  return [
    "This push was not run: this checkout is older than the Agent Bash sandbox, so its push would run inside it and could not land. Rebase, then push again:",
    "  1. uncommitted work goes in a temporary commit: git add -A && git commit -m tmp",
    "  2. git fetch origin main",
    "  3. git rebase origin/main",
    '  4. ./equin push -m "<message>", as the whole Bash call (it lands the branch as one commit under that message)',
    // The guards answer the same call, not knowing it is refused.
    "Nothing is running: a note beside this one saying the push was started in the background, or to end your turn and wait for it, does not apply.",
  ].join("\n");
}
