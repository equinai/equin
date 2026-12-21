import { z } from "zod";
import { Mcp } from "@plugins/infra/plugins/mcp/server";
import {
  addTaskDependency,
  createTask,
  getConversation,
  getTask,
  withTaskStatusBatch,
} from "@plugins/tasks/plugins/tasks-core/server";
import { db } from "@plugins/database/server";
import {
  DEFAULT_MODEL_CHOICE,
  ModelChoiceSchema,
  SELECTABLE_FAMILIES,
} from "@plugins/conversations/plugins/model-provider/core";
import { getModelCatalog } from "@plugins/conversations/plugins/model-provider/plugins/catalog/server";
import { inheritLaunchOptions } from "@plugins/tasks/plugins/launch-options/server";
import { TaskTrackSchema } from "@plugins/tasks/plugins/task-track/core";
import { setTaskTrack } from "@plugins/tasks/plugins/task-track/server";
import {
  granted,
  grantOf,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/server";
import {
  TaskFilingStartSchema,
  tasksFile,
} from "@plugins/tasks/plugins/tasks-core/core";
import { armTaskAutoStart } from "../../server/internal/arm-auto-start";
import { rewireDependencies } from "../../server/internal/rewire-dependencies";
import {
  fileAddTask,
  fileIntoBacklog,
  type AddTaskPorts,
} from "./add-task-filing";
import { digestFor } from "./tree-digest";
import { describeFilingMandate } from "./tasks-file-capability";
import { getConfig } from "@plugins/config_v2/server";
import { taskFilingPromptsConfig } from "../../core";
import { fileToBacklog } from "@plugins/tasks/plugins/background-supervisors/server";
import { watchTask } from "@plugins/tasks/plugins/orchestration/plugins/watch/server";
import {
  recordUserRequest,
  verifyUserRequest,
} from "@plugins/tasks/plugins/task-request/server";
import { UserRequestCitationSchema } from "@plugins/tasks/plugins/task-request/core";
import { watchChildren } from "@plugins/tasks/plugins/orchestration/plugins/watch/plugins/capabilities/core";

// The real mutations behind `add_task`. The filing policy lives in
// add-task-filing.ts, which a test drives over an in-memory store.
const ports: AddTaskPorts = {
  grant: (conversationId) => grantOf(tasksFile, conversationId),
  getConversation,
  getTask,
  createTask: (input, userRequest) =>
    db.transaction(async (tx) => {
      const task = await createTask(input, tx);
      if (userRequest !== null)
        await recordUserRequest(task.id, userRequest, tx);
      return task;
    }),
  inheritLaunchOptions,
  // Each is ONE transaction, so its edges reach every tab together on commit.
  rewire: rewireDependencies,
  addDependencies: (taskId, dependsOnIds) =>
    withTaskStatusBatch(async (tx) => {
      for (const id of dependsOnIds) await addTaskDependency(taskId, id, tx);
    }),
  armAutoStart: armTaskAutoStart,
  setTrack: (taskId, track) => setTaskTrack(taskId, track),
  watchesChildren: async (conversationId) =>
    (await grantOf(watchChildren, conversationId)) !== null,
  watch: async (taskId, conversationId) => {
    await watchTask(taskId, { kind: "conversation", conversationId });
  },
  modelCatalog: getModelCatalog,
  verifyUserRequest,
  filingPrompts: () => getConfig(taskFilingPromptsConfig),
  async fileToBacklog(filing, userRequest) {
    const { taskId, role } = await db.transaction(async (tx) => {
      const filed = await fileToBacklog(filing, tx);
      if (userRequest !== null)
        await recordUserRequest(filed.taskId, userRequest, tx);
      return filed;
    });
    return { taskId, role: { id: role.id, name: role.name } };
  },
};

// Named from the code's family set, so a family added there is offered here
// with no edit; versions are never listed (they are runtime data).
const FAMILIES = SELECTABLE_FAMILIES.map((f) => `"${f}"`).join(", ");

export const addTaskTool = Mcp.tool({
  name: "add_task",
  // Only an agent whose mandate lets it file tasks sees the tool.
  when: granted(tasksFile),
  // Which tracks and start modes THIS caller's mandate allows: its Mandate
  // line itself (the user's editable prompt), never a restatement of it.
  liveDescription: async ({ conversationId }) => {
    const grant = await grantOf(tasksFile, conversationId);
    return grant === null
      ? null
      : `## Your mandate\n\n${describeFilingMandate(grant)}`;
  },
  description: `Add a task to the equin task tree.

Task titles and descriptions should state the PROBLEM or ISSUE to solve —
not instructions on how to solve it.
The agent that picks up the task will design and plan the solution itself.
Good: "Login button unresponsive on mobile". Bad: "Fix login button by
adding a touchstart handler in auth.tsx".

Which tracks and start modes you may use is set by your task's mandate (its
line is repeated at the end of this description). The result carries
a digest of what changed in your task tree since you last looked
(\`task_tree\` reads the whole tree).

## track (required) — who asked for it?

The quick heuristic is WHERE THE TASK CAME FROM:

- The USER asked for it (they requested the feature, reported the issue,
  or told you to file it) → \`main\`.
- YOU came up with it (something you noticed, a caveat, a cleanup, an
  idea, a bug you found along the way) → \`sidequest\`.

The heuristic stands for the underlying question: is the feature you are
working on unfinished until this task is done? What the user asked for is
the critical path. What an agent finds along the way usually is not.

- \`main\` — yes, it is ON THE CRITICAL PATH: a remaining step without which
  the feature is not done. A main-track task after a single task is spliced
  into that task's dependency chain.

- \`sidequest\` — no, it is OFF the critical path: every follow-up the feature
  can ship without — improvements, caveats, cleanup, unrelated bugs, ideas,
  "while I was here" findings. A sidequest runs after the task it names
  (default: your current task) but is NEVER spliced into its chain (that
  task's dependents do not wait on it), and is never a \`prerequisite\` (it
  would block the main track). No chaining needed: file each sidequest on its
  own, in parallel.

Being a follow-up of your work does NOT make a task main — every filed task
comes after something. An issue you discovered yourself is a sidequest even
when it feels important; the user can promote it. When unsure, file a
sidequest.

## user_request — did the USER ask for it?

Who asked is recorded by the tooling, not by your words: every tree line,
the task's header and its agent's prompt say \`user asked\` only when you
pass \`user_request\` and the server finds it — the user's own words in THIS
conversation (\`{ "said": "<their words, verbatim>" }\`, three words or
more, from a message they typed here, or from your task's prompt where
the user typed it (a Home prompt, a Wish, the context they added in a launch
form, their edit of the task's description — never a template around it), not
a supervisor's message, an event, or your question's options), or a
decision of your task they answered, by a pick or a note of their own (\`{ "decision": "D23" }\`). A citation that is not there refuses the
filing. Without it the task is recorded as filed by you on your own. Never
write in the title or description that the user asked: the record says it.
A task relaying an ask from further up the tree (your supervisor's brief, a
root task the user filed) is yours: the tree already shows where it hangs.

## start (required) — when does it launch?

- \`now\` — filed under your task with no dependency, and armed: an agent
  launches on it right away. \`after\` is an error.
- \`after\` — runs after the tasks in \`after\` (default: your current task,
  unless your mandate says otherwise — see "No \`after\`" below), armed: an
  agent launches on it once they are done.
- \`manual\` — wired after the same way, but never armed: it waits for a
  person to start it. \`model\` is an error.

In an interactive conversation the mandate typically allows \`main\` with
\`after\` and \`sidequest\` with \`manual\` — a misfiled main task launches an
agent on its own, a misfiled sidequest just waits for a human.

## after / relation — the dependency wiring

- One \`after\` task (or none: your current task — see "No \`after\`" below) — \`relation\` says how
  the new task connects to it:
  - \`followup\` (default): the new task depends on it AND (main track) its
    existing dependents are rewired to wait on the new task instead — the new
    task is inserted into the chain. Use for "next step" decomposition.
  - \`prerequisite\` (main track only): it depends on the new task AND its
    existing dependencies transfer to the new task. Use when you discover
    something must happen before the current work.
- Several \`after\` tasks — a join: the new task waits on all of them and is
  spliced into no chain. \`relation\` is an error.

**No \`after\`.** Normally it means your current task: the new task is
blocked until your task is done, and the result's \`after_default\` says so.
A supervisor's root files differently (its mandate, listed below, says
"depends on nothing"): its own task stays in progress while the tasks it files
run, so a task waiting on it could never launch — with no \`after\` the task
depends on nothing (\`after\` arms it at once), and a \`relation\` needs an
explicit \`after\`. A task already wired to wait on your task is freed with
\`edit_task\`'s \`remove_after\`.

A task you file works under YOUR mandate, whatever its description says: filed
by a supervisor, it runs as a worker — it reports to you and cannot ask the
user for decisions. A supervisor that wants a task to run as a supervisor
itself files it with \`supervise: true\` (when its mandate grants it): a
sub-supervisor, which leads that part with workers of its own and reports
back. Never file a task to take over your own work: hand it to a
fresh conversation with \`handoff\` (when your mandate grants it).

## Examples

**Next step of the feature:**

  { "title": "Add dark mode support", "description": "...", "track": "main", "start": "after" }

**Linear main-track chain** — chain each call off the previous one:

  { "title": "Step 1", "track": "main", "start": "after" }                    → id: "X1"
  { "title": "Step 2", "track": "main", "start": "after", "after": ["X1"] }  → id: "X2"
  { "title": "Step 3", "track": "main", "start": "after", "after": ["X2"] }  → id: "X3"

If B was waiting on A, the chain auto-rewires: B → X3 → X2 → X1 → A.

**Sidequests** — off the critical path, no chaining:

  { "title": "Flaky retry in upload test", "track": "sidequest", "start": "manual" }
  { "title": "Dead helper left in utils.ts", "track": "sidequest", "start": "manual" }

**Prerequisite** — insert before the current task (main track only):

  { "title": "Write design doc", "track": "main", "start": "after", "relation": "prerequisite" }

A now depends on the new task. A's old deps are rewired to the new task.

**Join** — a step that needs two earlier ones:

  { "title": "Integrate", "track": "main", "start": "after", "after": ["X1", "Y1"] }

## Guidelines

For the main track, prefer **linear chains** over fan-out. Each downstream
task picks up cold from the prior task's outcome, and intermediate work
frequently surfaces issues that should reshape what comes after — a linear
chain lets the next agent see the actual outcome instead of executing a stale
plan.

**Filing several next steps from your current work?** Chain them off your
current task — do NOT fan them out as independent siblings. Leave \`after\`
unset on the FIRST call (it defaults to the current conversation's task),
then pass the previous call's returned \`task_id\` as \`after\` on each
subsequent call. The whole chain then hangs off your current (still-open)
task, so nothing launches until your work here completes — file them
straight away with start \`after\`; there is no need to ask the user first or
to file them \`manual\` to avoid launching agents prematurely. (A
supervisor's root, whose tasks depend on nothing by default, runs the first
step at once; chain the rest off it with explicit \`after\` ids.)

**Filing a mix?** File the sidequests (no \`after\`) and the main-track chain
(first call without \`after\`, then chained) from the same task: the
sidequests hang off your task in parallel, and the main chain takes over its
place in the dependency graph (from a supervisor's root, both depend on
nothing unless you name an \`after\`).`,
  inputSchema: {
    title: z.string().min(1).describe("Short title for the task."),
    description: z
      .string()
      .optional()
      .describe(
        "Optional longer description of the problem or issue. Describe WHAT is wrong or needed, not HOW to fix it.",
      ),
    track: TaskTrackSchema.describe(
      "Heuristic: the user asked for it → `main`; you (the agent) came up with it → `sidequest`. " +
        "`main`: on the critical path — the current feature is unfinished until it is done; spliced into the chain after a single task. " +
        "`sidequest`: off the critical path — any follow-up, caveat, bug or cleanup the feature can ship without; " +
        "runs after its task, never spliced into its chain. When unsure, `sidequest`.",
    ),
    start: TaskFilingStartSchema.describe(
      "`now`: under your task, no dependency, launched right away. " +
        "`after`: launched once the `after` tasks (default: your task, or none for a supervisor's root) are done. " +
        "`manual`: wired the same way, never launched — a person starts it. " +
        "Your mandate lists which modes each track allows.",
    ),
    after: z
      .array(z.string())
      .min(1)
      .optional()
      .describe(
        "With start `after` / `manual`: the task ids it runs after. Defaults to the current conversation's task — or to none when your mandate says so (a supervisor's root); the result's `after_default` says which. " +
          "One id: wired per `relation` (use a previous call's task_id to chain main-track steps linearly). " +
          "Several: a join — waits on all, spliced into no chain. An error with start `now`.",
      ),
    relation: z
      .enum(["followup", "prerequisite"])
      .optional()
      .describe(
        "A single `after` only — how the new task connects to it. " +
          "`followup` (default): new task depends on it, its dependents rewired (main) or left alone (sidequest). " +
          "`prerequisite` (main only): it depends on the new task, its deps transfer.",
      ),
    user_request: UserRequestCitationSchema.optional().describe(
      'Only when the USER asked for this task: where they did, checked before the task is written and recorded with it. `{ "said": "<the user\'s words, verbatim, 3+ words>" }` — a message the user typed in this conversation, or their own typed words in your task\'s prompt (never a template around them); `{ "decision": "dec-…" | "D23" }` — a decision of your task the user answered, by a pick or a note of their own. Absent: recorded as filed by you on your own.',
    ),
    background_supervisor: z
      .string()
      .min(1)
      .optional()
      .describe(
        "File into a background supervisor's backlog instead of under your task: a listed background supervisor's id (`srole-…`, from your system prompt's Background supervisors) — a long-lived owner of one area that works its backlog in sessions of its own; the task leaves your tree and you do not hear back. Needs start `manual`; no `after` / `relation` / `model`. Only when your mandate allows it. Not `supervise`.",
      ),
    supervise: z
      .boolean()
      .optional()
      .describe(
        "true: the task runs as a sub-supervisor — a supervisor of its own subtree (it files, starts and manages its own workers, and may file sub-supervisors), which brings what needs the user to you and reports back to you once done. Absent: a worker under your mandate. Only when your mandate allows it; not with `background_supervisor`.",
      ),
    model: ModelChoiceSchema.optional().describe(
      `The model the task launches with (an error with start \`manual\`): a family (${FAMILIES}) runs that family's newest version ` +
        "when the task launches — use one unless a specific version is required. " +
        'A pinned version is "<family>-<major>[-<minor>]"; it must be one this machine can run (an unknown or retired version is refused with the current list). ' +
        `Defaults to your mandate's model for the track, else "${DEFAULT_MODEL_CHOICE}". Use Sonnet only for purely mechanical refactoring (no design decisions, no unknowns).`,
    ),
  },
  async handler(input, { conversationId }) {
    const { background_supervisor, supervise, ...filing } = input;
    if (background_supervisor !== undefined && supervise === true)
      throw new Error(
        "`supervise` files a sub-supervisor under your task (it reports back to you); `background_supervisor` files into a background supervisor's backlog (it leaves your tree) — pass one of them.",
      );
    const result =
      background_supervisor === undefined
        ? await fileAddTask({ ...filing, supervise }, conversationId, ports)
        : await fileIntoBacklog(
            { ...filing, background_supervisor },
            conversationId,
            ports,
          );
    const digest = await digestFor(conversationId);
    return {
      content: [
        {
          type: "text",
          text: digest
            ? `${JSON.stringify(result)}\n\n${digest}`
            : JSON.stringify(result),
        },
      ],
    };
  },
});
