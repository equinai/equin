import { Mcp } from "@plugins/infra/plugins/mcp/server";
import { SystemPrompt } from "@plugins/conversations/plugins/system-prompt/server";
import { CompactionContext } from "@plugins/conversations/plugins/compaction-context/server";
import { fitToBudget } from "@plugins/conversations/plugins/compaction-context/core";
import {
  TaskStatusSchema,
  isBlockedStatus,
  tasksFile,
} from "@plugins/tasks/plugins/tasks-core/core";
import {
  granted,
  grantOf,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/server";
import {
  taskTree,
  treeDigest,
  treeSnapshot,
  TreeDigest,
} from "@plugins/tasks/plugins/orchestration/plugins/tree-digest/server";
import { listSidequestIds } from "@plugins/tasks/plugins/task-track/server";
import { listArmedIn } from "@plugins/tasks/plugins/auto-start/server";
import { pickedByPerson } from "@plugins/tasks/plugins/auto-start/core";

/** An armed task's word: the model it launches with, and whose pick it is.
 * No comma: a tree line is read back by splitting its words on them. */
export function armedWord(marker: {
  model: string;
  armedFrom: string;
}): string {
  return pickedByPerson(marker.armedFrom)
    ? `armed on ${marker.model} (picked by a person)`
    : `armed on ${marker.model}`;
}

/**
 * What a digest line says beyond id, title and status — the words the generic
 * digest cannot know: the track, and whether a not-yet-started task will
 * launch on its own (`armed on <model>`, and whether a person picked that
 * model on the task) or waits for a person (`manual`).
 */
export const tasksDigestAnnotation = TreeDigest.Annotation({
  id: "tasks",
  annotate: async (tasks) => {
  const ids = tasks.map((t) => t.id);
  const [sidequests, armed] = await Promise.all([
    listSidequestIds(ids),
      listArmedIn(ids).then((all) => new Map(all.map((m) => [m.taskId, m]))),
  ]);
  return new Map(
    tasks.map((t) => {
      const words = [sidequests.has(t.id) ? "sidequest" : "main"];
      const status = TaskStatusSchema.parse(t.status);
        const marker = armed.get(t.id);
        if (marker !== undefined) words.push(armedWord(marker));
      else if (status === "new" || isBlockedStatus(status))
        words.push("manual");
      return [t.id, words];
    }),
  );
  },
});

/** The digest `add_task` appends to its result. */
export async function digestFor(conversationId: string): Promise<string> {
  const digest = await treeDigest({ conversationId });
  return digest?.text ?? "";
}

/** The whole tree, read-only — the digest's overflow points here. */
export const taskTreeTool = Mcp.tool({
  name: "task_tree",
  when: granted(tasksFile),
  description:
    "Read the whole task tree your mandate covers: one line per task (id, title, status, track, armed on which model / manual), indented by nesting, your own task marked. Read-only. `add_task` results already carry what changed since you last looked; call this when that digest was cut short, or to re-read the whole tree.",
  inputSchema: {},
  async handler(_input, { conversationId }) {
    const text = await taskTree({ conversationId });
    return {
      content: [
        { type: "text", text: text ?? "This conversation has no task." },
      ],
    };
  },
});

/**
 * The tree, in the agent's system prompt — the whole tree at every spawn
 * (launch and resume: a resumed process's new system prompt replaced the one
 * that held the last whole tree), capped like a digest, then the cursor
 * advanced so the `add_task` digests list only what changed since.
 */
export const treeSection = SystemPrompt.Section({
  id: "tree-digest",
  label: "Task tree",
  heading: "Task tree",
  // The tree is the mandate's subtree, shown only under a `tasks.file` grant.
  followsMandate: true,
  // Data, not instructions: one line per task (id, title, status words) —
  // the same text `add_task` and `task_tree` answer with.
  listing: async (conversationId) => {
    if ((await grantOf(tasksFile, conversationId)) === null) return null;
    const digest = await treeSnapshot({ conversationId });
    return digest === null ? null : digest.text;
  },
});

/**
 * The tree, handed back after a compaction: the summary folds away every
 * digest the agent was given, and the tree is its memory of the work around it.
 * Cut to the room the instructions left (`fit`): the agent can re-read the
 * whole tree with `task_tree`, and the footer says so.
 */
export const treeAfterCompaction = CompactionContext({
  id: "task-tree",
  size: "fit",
  restore: async (conversationId, budget) => {
    if ((await grantOf(tasksFile, conversationId)) === null) return "";
    const text = await taskTree({ conversationId });
    if (text === null) return "";
    return fitToBudget(
      `## Task tree\n\n${text}`,
      budget,
      (cut) => `+${cut} more lines — call \`task_tree\` for the whole tree`,
    );
  },
});
