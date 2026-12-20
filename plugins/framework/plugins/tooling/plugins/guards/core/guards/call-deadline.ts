import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  callDeadline,
  callDeadlineArg,
  handoffOpOf,
} from "@plugins/framework/plugins/cli/plugins/call-handoff/core";
import { defineGuard } from "../define-guard";
import { parseShell } from "../parse-shell";
import type { BashInput } from "../types";
import { cliWordsIn } from "./background-ops";

/** The harness's ceiling for a foreground Bash call (ms). */
export const MAX_FOREGROUND_TIMEOUT_MS = 600_000;

/**
 * `./equin push` and the rest of the text, when the text starts with exactly
 * that (the spelling the sandbox's excluded command matches: no path in
 * front, no other name of the CLI). That the call is ONLY this is checked on
 * the parse: one call, no heredoc.
 */
const BARE_PUSH = /^(\.\/equin push)(?=\s|$)([\s\S]*)$/;

/** The harness's default life for a background task when the call names none (ms). */
const DEFAULT_BACKGROUND_TIMEOUT_MS = 1_800_000;

/**
 * A call running a hand-off op (`build`, `push`, `check`, `test`, `deps
 * upgrade`) tells it when the call will be cut off — foreground or background.
 *
 * The op runs off the call and hands itself off at that instant
 * (`cli/call-handoff`): it keeps running and the call ends with
 * `./equin await <op>` as the way to its verdict. Only this hook knows the
 * limit, so the command gets an `export` in front — `export`, not a `VAR=… cmd`
 * prefix, so every op of a chain shares the one deadline
 * (`./equin check a && ./equin test b`).
 *
 * The limit is the one in force when the call runs: a foreground call's is
 * raised to the 600 s ceiling first (no shorter limit serves an op); a
 * background call's was already raised by `background-timeout`, which runs
 * before this guard, so `input.timeout` is the 2 h ceiling.
 *
 * One call shape gets the deadline as the op's first ARGUMENT instead
 * (`./equin push --call-deadline=<ms> …`, which the CLI takes back out of its
 * argv): a call that is nothing but one `./equin push …`. The Agent Bash
 * sandbox runs exactly that call outside itself, matched by Claude Code on
 * the whole command text, and an `export …;` in front made every agent push
 * run inside, where it cannot reach main (measured 2026-12-20,
 * task-1797779549-ql6y39). Whether the session is sandboxed is not asked: one
 * spelling for the bare push, so it is the one every push exercises.
 *
 * A rewrite, never a denial: it changes nothing the command does before the
 * deadline, and after it, it is the difference between a handle and none.
 */
export const callDeadlineGuard = defineGuard<BashInput>({
  name: "call-deadline",
  matcher: "Bash",
  check(input) {
    const cmd = input.command;
    if (!cmd) return null;
    const parsed = parseShell(cmd);
    const runsHandoffOp = cliWordsIn(parsed).some(
      (words) => handoffOpOf(words, "prefix") !== null,
    );
    if (!runsHandoffOp) return null;
    const background = input.run_in_background === true;
    const timeout = background
      ? (input.timeout ?? DEFAULT_BACKGROUND_TIMEOUT_MS)
      : MAX_FOREGROUND_TIMEOUT_MS;
    const deadline = callDeadline(Date.now(), timeout);
    const barePush = BARE_PUSH.exec(cmd);
    const command =
      barePush !== null && parsed.calls.length === 1 && parsed.code === cmd
        ? `${barePush[1]!} ${callDeadlineArg(deadline)}${barePush[2]!}`
        : `export ${envName("CALL_DEADLINE")}=${deadline}; ${cmd}`;
    return {
      rewrite: {
        timeout,
        command,
      },
      note: null,
    };
  },
});
