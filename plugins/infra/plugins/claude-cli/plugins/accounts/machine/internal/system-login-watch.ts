import { defineFileWatcher } from "@plugins/infra/plugins/file-watcher/server";
import { CLAUDE_USER_CONFIG } from "@plugins/infra/plugins/paths/core";
import { readSystemLogin, type SystemLogin } from "./system-login";

// The computer's login changing, as an event. Signing in as someone else — in
// a terminal or in the app — rewrites Claude Code's user config and announces
// nothing else: Claude Code stays `ready` throughout, so no probe is ever
// asked for. Until 2026-12-21 nothing heard it: the usage limits shown (and
// "Resume all", held by them) stayed the previous login's until an agent
// started under the new one happened to write a reading.

/** Follows Claude Code's user config: the one file that names the login. */
export const systemLoginWatcher = defineFileWatcher({
  name: "claude-accounts.system-login",
  description:
    "Notices when the computer's Claude Code is signed in to another claude.ai account, so the usage limits and the launch checks follow the new login at once.",
  // The one named file, never its folder (the home folder). Followed on
  // kqueue: Claude Code replaces the file through a rename.
  writesWhileOpen: true,
  // Every running agent rewrites this file (start-up counters, project
  // stats): one look per burst. Each look is a stat plus, when the file
  // moved, one read of it (`readSystemLogin`).
  debounceMs: 1000,
  ceilingMs: 5000,
});

function keyOf(login: SystemLogin): string {
  return login.kind === "signed-in" ? login.accountUuid : "";
}

/**
 * Run `onChange` whenever the computer's Claude Code login becomes another
 * one (another account, signed out, signed in) — not on the file's other
 * rewrites. Measured from the login at the call. Resolves to the stop once
 * the watch is open.
 */
export async function watchSystemLogin(
  onChange: (login: SystemLogin) => void | Promise<void>,
): Promise<() => Promise<void>> {
  let seen = keyOf(await readSystemLogin());
  const watcher = await systemLoginWatcher.start({
    files: [CLAUDE_USER_CONFIG],
    onChange: async () => {
      const login = await readSystemLogin();
      const key = keyOf(login);
      if (key === seen) return;
      seen = key;
      await onChange(login);
    },
  });
  return () => watcher.stop();
}
