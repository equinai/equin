import type {
  Check,
  CheckContext,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import { grepCode } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import {
  definedPermission,
  definingPlugin,
  uncontributed,
  type Definition,
} from "./internal/permissions";

const DEFINE = "defineOAuthPermission(";

/**
 * Every OAuth permission reaches the Accounts pane and the health report.
 *
 * No flaw: types already refuse bare scopes, but a plugin's contributions are
 * read from its barrel, so "defined and not contributed" has no type.
 */
const permissionsContributed: Check = {
  id: "auth:permissions-contributed",
  description:
    "every OAuth permission (defineOAuthPermission) is contributed as Auth.Permission by the web barrel of the plugin that defines it, so the health report shows it when it is missing",
  outOfScope: ["test", "e2e", "script"],
  async run(ctx: CheckContext): Promise<CheckResult> {
    const repo = await ctx.repo();
    const calls = await grepCode({
      root: repo.root,
      pattern: /\bdefineOAuthPermission\(/,
      grepArg: DEFINE,
      fixed: true,
      maskStrings: true,
      pathspecs: ["*.ts", "*.tsx"],
    });
    const problems: string[] = [];
    const definitions: Definition[] = [];
    for (const { path, line, text } of calls) {
      const plugin = definingPlugin(path);
      if (plugin === null || /\bfunction defineOAuthPermission\b/.test(text))
        continue;
      const name = definedPermission(text);
      if (name === null)
        problems.push(
          `${path}:${line} — define it as \`export const <name> = defineOAuthPermission({ … })\``,
        );
      else definitions.push({ plugin, name, at: `${path}:${line}` });
    }
    for (const plugin of new Set(definitions.map((d) => d.plugin))) {
      const barrel = await repo.read(`${plugin}/web/index.ts`);
      problems.push(
        ...uncontributed(
          definitions.filter((d) => d.plugin === plugin),
          barrel,
        ).map((d) => `${d.at} — ${d.name} is not in ${plugin}/web/index.ts`),
      );
    }
    if (problems.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${problems.length} OAuth permission(s) the health report would never show:\n  ${problems.join("\n  ")}`,
      hint: 'Contribute `Auth.Permission({ permission: <name> })` from that web barrel. An optional feature says `whenMissing: "info"` (a grey line); it is never left out. See plugins/auth/CLAUDE.md.',
    };
  },
};

export default permissionsContributed;
