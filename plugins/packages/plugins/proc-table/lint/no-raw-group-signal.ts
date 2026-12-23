import { lintRuleCreator } from "@plugins/framework/plugins/tooling/plugins/lint/core";
import type { TSESTree } from "@typescript-eslint/utils";

const createRule = lintRuleCreator(import.meta.url);

const MODULE = "@plugins/packages/plugins/proc-table/core";

/** `process.kill`. */
function isProcessKill(callee: TSESTree.Node): boolean {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "process" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "kill"
  );
}

/**
 * no-raw-group-signal
 *
 * `process.kill(-pgid, …)` was hand-written in four places outside the
 * shared function, and none expected EPERM. On macOS a group whose members have all
 * exited but are not reaped yet answers EPERM, so each threw when its target
 * ended just before the signal (report-1797993566-uj8jom).
 * `signalProcessGroup` tells that from a live group it may not signal.
 *
 * No flaw: `process.kill` is the platform's API, whose negative-pid spelling
 * cannot be removed. Syntactic: a pid argument written as a negation; one
 * negated into a variable first is not seen.
 */
export default createRule({
  name: "no-raw-group-signal",
  meta: {
    type: "problem",
    docs: {
      description:
        "A process group is signalled by signalProcessGroup (packages/proc-table), never a hand-written process.kill(-pgid, …).",
    },
    schema: [],
    messages: {
      raw: `\`process.kill(-pgid, …)\` answers EPERM on macOS both for a group that has just exited (zombies) and for one that is not ours, and \`-1\` signals every process of the account. Use \`signalProcessGroup(pgid, signal)\` from "${MODULE}" ("signalled" | "exited", throws when a live group refuses); signal 0 only asks, and unlike \`isProcessGroupAlive\` it does not count a group of zombies as alive. No flaw: process.kill is the platform's API and cannot be narrowed.`,
    },
  },
  defaultOptions: [],
  create(context) {
    return {
      CallExpression(node) {
        const target = node.arguments[0];
        if (
          isProcessKill(node.callee) &&
          target?.type === "UnaryExpression" &&
          target.operator === "-"
        )
          context.report({ node, messageId: "raw" });
      },
    };
  },
});
