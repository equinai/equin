import { z } from "zod";
import { PromptMarkdownSchema } from "@plugins/primitives/plugins/text-editor/core";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import { ConversationSchema } from "@plugins/tasks/plugins/tasks-core/core";
import { ModelChoiceSchema } from "@plugins/conversations/plugins/model-provider/core";
import { WorkspaceSpecSchema } from "@plugins/conversations/plugins/workspace/core";
import {
  turnIdKind,
  TurnStateSchema,
} from "@plugins/conversations/plugins/turn-ledger/core";
import { ConversationRuntimeIdSchema } from "@plugins/conversations/plugins/runtime-catalog/core";

// --- Body schemas ---

/**
 * The task's own text as a launch's first message: `{ from: "task" }` asks the
 * server to build it (`buildTaskPrompt`: title + description) when the request
 * arrives — after the caller's last save committed — so a browser launch never
 * reads the task first to send its text back.
 */
const TaskPromptSchema = z.object({ from: z.literal("task") }).strict();

export const CreateConversationBodySchema = z
  .object({
    taskId: z.string().optional(),
    attemptId: z.string().optional(),
    // The first message: text the caller wrote, or the launching task's own
    // (`TaskPromptSchema`, with `taskId`). Omitted: the agent starts idle.
    prompt: z.union([z.string(), TaskPromptSchema]).optional(),
    // Omitted: the fork source's, else the default (runtime-catalog).
    runtime: ConversationRuntimeIdSchema.optional(),
    // Strict enum — an unknown/typo model id is rejected loudly at the endpoint
    // boundary (400) rather than silently coerced to the default. A family
    // ("opus") or a pinned version; the spawn resolves it. This is an *input*
    // schema; stored model fields read back from the DB stay tolerant.
    model: ModelChoiceSchema.optional(),
    forkFromConversationId: z.string().optional(),
    // With `forkFromConversationId`: fork from just before this user message (its
    // transcript line uuid, carried by the `user-text` row) rather than the end.
    forkAtMessageUuid: z.string().optional(),
    // Where a NEW attempt runs (default: a worktree). A scratch spec's input is
    // validated by its profile when the attempt is created.
    workspace: WorkspaceSpecSchema.optional(),
    // The plugin id of the surface launching it: the conversation's
    // `launchedFrom` (tasks-core/core/launch-cause.ts). Required — a launch
    // names where it comes from.
    launchedFrom: z.string().min(1),
  })
  .refine((b) => !b.forkAtMessageUuid || !!b.forkFromConversationId, {
    message: "forkAtMessageUuid requires forkFromConversationId",
    path: ["forkAtMessageUuid"],
  })
  .refine((b) => typeof b.prompt !== "object" || b.taskId !== undefined, {
    message: 'prompt { from: "task" } requires taskId',
    path: ["prompt"],
  });
export type CreateConversationBody = z.infer<
  typeof CreateConversationBodySchema
>;

export const PostTurnBodySchema = z.object({
  /** The prompt field's markdown (`PromptMarkdown`): its attachment refs are resolved for the agent. */
  text: PromptMarkdownSchema.check(z.minLength(1)),
  /**
   * The turn's ledger id (conversations/turn-ledger), minted by the client so a
   * repeated request is a no-op. Omitted by older clients: the server mints one.
   */
  turnId: turnIdKind.schema.optional(),
});
export type PostTurnBody = z.infer<typeof PostTurnBodySchema>;

// --- Query schemas ---

export const ListTurnsQuerySchema = z.object({
  since: z.string().optional(),
});
export type ListTurnsQuery = z.infer<typeof ListTurnsQuerySchema>;

export const DeleteConversationQuerySchema = z.object({
  name: z.string(),
});
export type DeleteConversationQuery = z.infer<
  typeof DeleteConversationQuerySchema
>;

// --- Endpoint definitions ---

export const listConversations = defineEndpoint({
  route: "GET /api/conversations",
  response: z.array(ConversationSchema),
});

export const getConversation = defineEndpoint({
  route: "GET /api/conversations/:id",
  response: ConversationSchema,
});

export const createConversation = defineEndpoint({
  route: "POST /api/conversations",
  body: CreateConversationBodySchema,
  response: ConversationSchema,
  // Regression backstop: the interactive Launch path must never again block on
  // worktree-scale subprocess work (the `setupWorktree` checkout is now off in a
  // durable job). If this endpoint's in-process time creeps back over 1 s, the
  // slow-ops pipeline files a report — catching any re-introduced blocking work.
  slowThresholdMs: 1000,
  needsMachine: { feature: "Launching an agent" },
});

export const deleteConversation = defineEndpoint({
  route: "DELETE /api/conversations",
  query: DeleteConversationQuerySchema,
  internal: {
    why: "Only e2e scripts and server code delete a conversation by name; no browser surface calls it.",
  },
});

export const postConversationTurn = defineEndpoint({
  route: "POST /api/conversations/:id/turn",
  body: PostTurnBodySchema,
  // The server's finalText (attachment refs rewritten to @<disk-path>, trimmed).
  // The pending-turn store matches THIS against the transcript — the raw draft
  // never appears verbatim in the session JSONL. `held`: the conversation was
  // still `starting`, so the server kept the turn and delivers it once the agent
  // can take input (server/internal/turns.ts). `turnId`: the turn's ledger
  // row — the client's own id when it sent one.
  response: z.object({
    resolvedText: z.string(),
    held: z.boolean(),
    turnId: z.string(),
  }),
  needsMachine: { feature: "Sending a message to an agent" },
});

/**
 * Type a `failed` or `unverified` ledger turn again (404 unknown turn, 409 any
 * other state). Answers with where the row stands after the attempt.
 */
export const retryConversationTurn = defineEndpoint({
  route: "POST /api/conversations/:id/turns/:turnId/retry",
  response: z.object({ turnId: z.string(), state: TurnStateSchema }),
  needsMachine: { feature: "Sending a message to an agent" },
});

/**
 * Take a `failed` or `unverified` ledger turn back instead of retrying it: it
 * becomes `withdrawn` (Copy to draft, or Dismiss). 404 unknown turn,
 * 409 any other state.
 */
export const withdrawConversationTurn = defineEndpoint({
  route: "POST /api/conversations/:id/turns/:turnId/withdraw",
  response: z.object({ turnId: z.string(), state: TurnStateSchema }),
  needsMachine: { feature: "Sending a message to an agent" },
});

/**
 * Send now: interrupt the running turn so the messages waiting in the agent's
 * queue start at once (an interrupt leaves them queued; the CLI runs them
 * next). Unlike Stop, nothing is taken back.
 */
export const interruptConversationTurn = defineEndpoint({
  route: "POST /api/conversations/:id/interrupt",
  response: z.object({ ok: z.literal(true) }),
  needsMachine: { feature: "Sending a queued message now" },
});

/**
 * Interrupt the running turn only while the agent is still WRITING the
 * message the caller saw (`messageId`, from `conversations.partial-message`):
 * its last block is text or thinking. Voice mode sends a turn the user said
 * over a reply this way: once the agent moved on (a tool runs, the reply
 * ended, another turn started) the interrupt would stop that instead, so it
 * is not sent and the turn waits like a typed one (`interrupted: false`).
 * Decided on the computer, from the partial message it holds while a page
 * watches; nothing watched → not interrupted.
 */
export const interruptConversationWriting = defineEndpoint({
  route: "POST /api/conversations/:id/interrupt-writing",
  body: z.object({ messageId: z.string() }),
  response: z.object({ interrupted: z.boolean() }),
  needsMachine: { feature: "Sending a spoken message now" },
});

/**
 * How much a running agent thinks, set live: a thinking level, or
 * `as-launched` — back to the level it was started with.
 */
export const LiveEffortSchema = z.enum([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "as-launched",
]);
export type LiveEffort = z.infer<typeof LiveEffortSchema>;

/**
 * Change how much the running agent thinks from its next request on, without
 * a restart (voice mode lowers it while the user talks). Lasts for the
 * agent's process; ultracode, when launched with it, stays on. `outcome`:
 * `applied`, `not-running` (no agent: the next starts at its launch level),
 * or `unsupported` (a runtime or an agent that cannot be asked).
 */
export const setConversationEffort = defineEndpoint({
  route: "POST /api/conversations/:id/effort",
  body: z.object({ level: LiveEffortSchema }),
  response: z.object({
    outcome: z.enum(["applied", "not-running", "unsupported"]),
  }),
  needsMachine: { feature: "Changing an agent's thinking level" },
});

export const stopConversation = defineEndpoint({
  route: "POST /api/conversations/:id/stop",
  response: z.object({
    ok: z.boolean(),
    /** The text taken back into the draft, or null. */
    rewindText: z.string().nullable(),
    /**
     * The turn was stopped, but relaunching the agent failed: why, and what
     * became of the turn, in the runtime's words — shown to the user. Null
     * when the relaunch went through (or none was needed).
     */
    relaunchFailure: z.string().nullable(),
  }),
  needsMachine: { feature: "Stopping an agent" },
});

const TurnSchema = z.object({
  at: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  stopReason: z.string().optional(),
  messageId: z.string().optional(),
});

export const listConversationTurns = defineEndpoint({
  route: "GET /api/conversations/:id/turns",
  query: ListTurnsQuerySchema,
  response: z.object({
    turns: z.array(TurnSchema),
  }),
});
