import type TS from "typescript";
import {
  boundConst,
  declarationKey,
  formatUnreadable,
  unreadableAt,
  type CandidatesFor,
  type SourceAnalysis,
  type Unreadable,
} from "@plugins/framework/plugins/tooling/plugins/checks/plugins/source-analysis/core";

const SERVICE_FILE =
  "plugins/integrations/plugins/billing/server/internal/service.ts";

/** What makes a client, and what lists one in the catalogue. */
export const TARGETS = {
  define: { rel: SERVICE_FILE, name: "defineExternalService" },
  list: { rel: SERVICE_FILE, name: "ExternalService" },
} as const;

/** The barrels a plugin contributes to the catalogue from. */
const BARREL = /\/(server|machine)\/index\.ts$/;

/**
 * Every service client (`const x = defineExternalService(…)`) no plugin barrel
 * lists as `ExternalService(x)`, one line per offender, read from the syntax
 * tree. Fail-closed: a client bound to no `const` (nothing could list it) and
 * any use that cannot be read are offenders too. `shipped` leaves tests out.
 */
export async function unlistedClients(
  ts: typeof TS,
  analysis: SourceAnalysis,
  candidatesFor: CandidatesFor,
  shipped: (rel: string) => boolean,
): Promise<string[]> {
  const { found, unreadable } = await analysis.usesOf(TARGETS, candidatesFor);
  const unread: Unreadable[] = unreadable.filter((u) => shipped(u.site.rel));
  const listed = new Set<string>();
  const clients: { key: string; line: string }[] = [];
  for (const use of found) {
    if (use.kind !== "call" || !shipped(use.file.rel)) continue;
    if (use.key === "define") {
      const bound = boundConst(ts, use.file, use.call);
      if (bound === null)
        unread.push(
          unreadableAt(
            use.file,
            use.call,
            "a client bound to no const, so nothing can list it — bind it to one.",
          ),
        );
      else
        clients.push({
          key: declarationKey(bound),
          line: `${bound.site.rel}:${bound.site.line}: ${bound.name}`,
        });
      continue;
    }
    if (!BARREL.test(use.file.rel)) continue;
    const arg = use.call.arguments[0];
    if (arg === undefined || !ts.isIdentifier(arg)) {
      unread.push(
        unreadableAt(
          use.file,
          use.call,
          "ExternalService lists something other than a named handle — pass the const.",
        ),
      );
      continue;
    }
    const binding = await analysis.bindingOf(use.file, arg);
    if (binding.kind === "unreadable") unread.push(binding.unreadable);
    else if (binding.value.kind === "declaration")
      listed.add(declarationKey(binding.value.declaration));
  }
  return [
    ...clients.filter((c) => !listed.has(c.key)).map((c) => c.line),
    ...unread.map((u) => `unreadable: ${formatUnreadable(u)}`),
  ].sort();
}
