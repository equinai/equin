import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import {
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { agentPolicySettings } from "@plugins/framework/plugins/tooling/plugins/guards/plugins/agent-policy/core";
import { formatGenerated, writeGenerated } from "./write-generated";

/**
 * The repo's Claude Code project settings. Its protection keys — `hooks` and
 * `permissions.deny` — are derived from the guards plugin's one declaration of
 * the agent policy (`agentPolicySettings`), which every app launch also
 * carries; every other key is the repo's own context, hand-owned and kept as
 * it is.
 */
export const CLAUDE_SETTINGS_REL_PATH = ".claude/settings.json";

export function claudeSettingsPath(root: AppPath): AppPath {
  // `root`: the checkout root the caller works in.
  return joinAppPath(root, CLAUDE_SETTINGS_REL_PATH);
}

/** The settings file with its protection keys rewritten from the policy. */
export function renderClaudeSettings(root: AppPath): string {
  const file = claudeSettingsPath(root);
  const current: Record<string, unknown> = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)
    : {};
  const policy = agentPolicySettings();
  const permissions = (current.permissions ?? {}) as Record<string, unknown>;
  const next = {
    ...current,
    permissions: { ...permissions, deny: policy.permissions.deny },
    hooks: policy.hooks,
  };
  return `${JSON.stringify(next, null, 2)}\n`;
}

/** The settings file is out of date and this process may not write it. */
export class ClaudeSettingsClosedError extends Error {
  constructor(file: string, wanted: string, cause: unknown) {
    super(
      `${CLAUDE_SETTINGS_REL_PATH} must change (the agent policy changed), and this command may not write it: ` +
        `in an agent's session, Claude Code's sandbox keeps it read-only for Bash, and no setting or permission opens it.\n` +
        `The Edit and Write tools can write it. Give it exactly the content of\n  ${wanted}\n` +
        `then check that this prints nothing, and run the command again:\n  diff ${file} ${wanted}`,
      { cause },
    );
    this.name = "ClaudeSettingsClosedError";
  }
}

export async function generateClaudeSettings({
  root,
}: {
  root: AppPath;
}): Promise<void> {
  const file = claudeSettingsPath(root);
  const content = renderClaudeSettings(root);
  try {
    await writeGenerated({ file, content });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES") throw err;
    const wanted = join(
      mkdtempSync(join(tmpdir(), "claude-settings-")),
      "settings.json",
    );
    writeFileSync(wanted, await formatGenerated({ file, content }));
    throw new ClaudeSettingsClosedError(file, wanted, err);
  }
}
