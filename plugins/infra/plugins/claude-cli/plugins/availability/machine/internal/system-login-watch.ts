import { watchSystemLogin } from "@plugins/infra/plugins/claude-cli/plugins/accounts/machine";
import { recheckClaudeCodeNow } from "../../server/internal/status";

let stop: (() => Promise<void>) | null = null;

/**
 * Follow the computer's Claude Code login: when it becomes another one, probe
 * now ({@link recheckClaudeCodeNow} — the login changed, so a refusal Claude
 * gave the previous one is dropped). A login swapped for another leaves
 * Claude Code `ready` from start to end, and a `ready` answer is never
 * re-probed for its age, so without this nothing that rides a probe — the
 * usage limits served, the quota watch, model discovery — heard the swap.
 */
export async function startSystemLoginWatch(): Promise<void> {
  stop ??= await watchSystemLogin(async () => {
    await recheckClaudeCodeNow();
  });
}

export async function stopSystemLoginWatch(): Promise<void> {
  await stop?.();
  stop = null;
}
