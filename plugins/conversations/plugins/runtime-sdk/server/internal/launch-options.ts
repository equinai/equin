import type {
  LaunchFragment,
  LaunchPermissions,
} from "@plugins/conversations/plugins/workspace/server";
import type { LaunchPolicy } from "@plugins/conversations/plugins/agent-launch/server";
import {
  agentLaunchPolicy,
  LAUNCH_CLI_SETTINGS,
  mergeLaunchSettings,
} from "@plugins/conversations/plugins/agent-launch/server";
import type { CompactionHookEntry } from "@plugins/conversations/plugins/compaction-context/core";
import type { StopGateHookEntry } from "@plugins/conversations/plugins/stop-gate/core";
import {
  cliFlagFor,
  type ConversationModel,
} from "@plugins/conversations/plugins/model-provider/core";
import {
  resolveEffortFlag,
  resolveEffortSettings,
  type EffortLevel,
} from "@plugins/conversations/plugins/effort-provider/core";
import type { AgentLaunchIntent, AgentLaunchPrompt } from "../../core";

/** The CLI's own default when a workspace names no sources: all of them. */
const DEFAULT_SETTING_SOURCES = ["user", "project", "local"] as const;

/**
 * The session a launch runs, the one decision behind an intent's `resume`,
 * `resumeAt`, `resumeDropsTurn`, `fork` and `sessionId` ({@link sessionFields}).
 * Only a conversation's first start (`new`) and a `fork` — a new conversation —
 * mint a session id; every other kind names the conversation's own session, so
 * no launch of an existing conversation can move it onto an id its row does not
 * hold ({@link RelaunchSession}).
 */
export type LaunchSession =
  /** A conversation's first start: a new id the agent passes the SDK. */
  | { kind: "new" }
  /** A new conversation forked from session `from`: the SDK forks it under a new id. */
  | { kind: "fork"; from: string }
  | RelaunchSession;

/** The sessions an existing conversation can be launched on: always its own `id`. */
export type RelaunchSession =
  /** Carry on session `id` from its end. */
  | { kind: "resume"; id: string }
  /**
   * Session `id` resumed at `anchorUuid` with `promptUuid` dropped: a Stop
   * taking back an unanswered turn that is not the session's first.
   */
  | { kind: "rewind"; id: string; anchorUuid: string; promptUuid: string }
  /**
   * Session `id` started over, fresh, under the same id: nothing in it is kept
   * (a rewind or Stop back to its first message, or a resume of a session
   * whose fresh start never wrote its transcript). Its transcript must be off
   * disk first — the machine's start-over.ts moves it aside or refuses.
   */
  | { kind: "start-over"; id: string };

type SessionFields = Pick<
  AgentLaunchIntent,
  "resume" | "resumeAt" | "resumeDropsTurn" | "fork" | "sessionId"
>;

/** The intent fields a {@link LaunchSession} decides — the only place they are spelled. */
export function sessionFields(session: LaunchSession): SessionFields {
  const none = { resumeAt: null, resumeDropsTurn: null };
  switch (session.kind) {
    case "new":
      return {
        ...none,
        resume: null,
        fork: false,
        sessionId: crypto.randomUUID(),
      };
    case "fork":
      return {
        ...none,
        resume: session.from,
        fork: true,
        sessionId: crypto.randomUUID(),
      };
    case "resume":
      return {
        ...none,
        resume: session.id,
        fork: false,
        sessionId: session.id,
      };
    case "rewind":
      return {
        resume: session.id,
        resumeAt: session.anchorUuid,
        resumeDropsTurn: session.promptUuid,
        fork: false,
        sessionId: session.id,
      };
    case "start-over":
      return { ...none, resume: null, fork: false, sessionId: session.id };
  }
}

export interface SdkLaunchInput {
  cwd: string;
  launch: LaunchFragment;
  /**
   * The launch's own hook entries; the policy every runtime launches with
   * (`agentLaunchPolicy()`) is built from them and the fragment's `guards`
   * here, so the two cannot disagree.
   */
  hookEntries: { compaction: CompactionHookEntry; stopGate: StopGateHookEntry };
  model?: ConversationModel;
  effort?: EffortLevel;
  /** Which session the launch runs, and how: {@link LaunchSession}. */
  session: LaunchSession;
  /** The first turn: its ledger id and text. */
  prompt?: AgentLaunchPrompt;
  appendSystemPrompt?: string;
}

/**
 * The agent's launch options for one `create`: the workspace's typed fragment
 * mapped onto the SDK's own options one to one (where tmux renders it to argv),
 * and the launch's one settings object — the thinking mode, the fixed CLI
 * preferences, the policy every runtime launches with (hooks; its deny rules
 * unioned with the workspace's permissions into the one `permissions` key) and
 * the workspace's fragment, merged so a key two of them set throws. Unlike tmux there are no hooks of
 * this runtime's own: turns are confirmed by the agent's `turn_started` event
 * and questions held in `canUseTool`.
 */
export function sdkLaunchOptions(input: SdkLaunchInput): AgentLaunchIntent {
  const { launch } = input;
  const settingSources = [
    ...(launch.settingSources ?? DEFAULT_SETTING_SOURCES),
  ];
  if (
    launch.guards.from === "checkout" &&
    !settingSources.includes("project")
  ) {
    throw new Error(
      `launch in ${input.cwd}: guards come from the checkout's project settings, but the launch does not load them (setting sources: ${settingSources.join(", ")}) — the agent would run unguarded`,
    );
  }
  const policy = agentLaunchPolicy({
    ...input.hookEntries,
    guards: launch.guards.from,
  });
  return {
    cwd: input.cwd,
    // A checkout's hooks read `${GUARDS_ROOT:-$CLAUDE_PROJECT_DIR}`: the
    // checkout itself either way.
    guardsRoot:
      launch.guards.from === "checkout" ? input.cwd : launch.guards.root,
    model: input.model ? cliFlagFor(input.model) : null,
    effort: (input.effort && resolveEffortFlag(input.effort)) ?? null,
    settings: mergeLaunchSettings(
      input.effort ? resolveEffortSettings(input.effort) : undefined,
      LAUNCH_CLI_SETTINGS,
      {
        hooks: policy.hooks,
        permissions: launchPermissions(policy, launch.permissions),
      },
      launch.settings,
    ),
    settingSources,
    mcpServers: launch.mcpServers ? { ...launch.mcpServers } : null,
    strictMcpConfig: launch.strictMcpConfig ?? false,
    bashSandboxBySwitch: launch.bashSandboxBySwitch !== undefined,
    bashSandboxWorkspace: {
      pushOutside: launch.bashSandboxBySwitch?.pushOutside ?? false,
      toolPlaces: [...(launch.bashSandboxBySwitch?.toolPlaces ?? [])],
    },
    ...sessionFields(input.session),
    prompt: input.prompt && input.prompt.text.length > 0 ? input.prompt : null,
    appendSystemPrompt: input.appendSystemPrompt || null,
  };
}

/** The policy's deny rules plus the workspace's own allow / deny rules. */
function launchPermissions(
  policy: LaunchPolicy,
  workspace: LaunchPermissions | undefined,
): { allow?: string[]; deny: string[] } {
  return {
    ...(workspace?.allow ? { allow: [...workspace.allow] } : {}),
    deny: [...policy.permissions.deny, ...(workspace?.deny ?? [])],
  };
}

/**
 * A stopped agent's launch again, on one of the conversation's own sessions
 * ({@link RelaunchSession}): the same options, no first prompt (the session
 * holds its turns), and the session fields `session` decides. A relaunch has no
 * spelling for a new id: an id the conversation's row does not hold is one a
 * later resume never finds, so a turn taken back would come back with it.
 */
export function relaunchOptions(
  previous: AgentLaunchIntent,
  session: RelaunchSession,
): AgentLaunchIntent {
  return { ...previous, prompt: null, ...sessionFields(session) };
}
