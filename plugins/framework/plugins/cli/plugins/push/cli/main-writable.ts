import { constants } from "node:fs";
import { access } from "@plugins/packages/plugins/timed-fs/core";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

/**
 * What a push that cannot write the main checkout prints. Pure, so the wording
 * is tested.
 */
export function mainNotWritableMessage(mainWorktree: string): string {
  return [
    `This push cannot write the main checkout (${mainWorktree}), so it could not land. Nothing was changed.`,
    `Inside the Agent Bash sandbox only a call that is exactly the push runs outside it. Type it again as the whole Bash call:`,
    `  ./equin push -m "<message>"`,
    `with no \`cd … &&\`, no pipe, no redirection, no full path, no variable in front, and no backtick or \`$(…)\` in the message (a message of several lines is fine).`,
  ].join("\n");
}

/**
 * Whether this process may write the main checkout, asked of the kernel
 * without writing (access(2), which a sandbox profile answers too).
 *
 * No flaw: Claude Code decides from the call's text whether a command runs
 * outside its sandbox, and no setting covers a compound call, so a push typed
 * in another shape runs inside, where it would fail at its first write to
 * main, after its rebase, checks and wait on the push lock.
 */
export async function canWriteMainCheckout(
  mainWorktree: AppPath,
): Promise<boolean> {
  try {
    await access(mainWorktree, constants.W_OK);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") return false;
    throw err;
  }
}
