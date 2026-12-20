/**
 * The instants of one agent launch, in the order they normally happen, after
 * the request itself (the conversation row's creation — the record's
 * `requestedAt`, offset 0). A closed list: every writer names one, and the
 * stats derive their rows from it.
 *
 * Each mark is a `ClockStamp` (packages/sleep-clock/stamp) taken by the
 * process that saw it — the backend, the checkout child, the agent: the wall
 * instant and the machine's sleep clock at it, both machine-wide, so any two
 * marks compare and a stretch between them is judged on AWAKE time
 * (`awakeBetween`). A Mac that sleeps through a launch has not spent that nap
 * launching (2026-11-21: a 2 h "request → first token" was 110 s awake).
 */
export const LAUNCH_PHASES = [
  {
    id: "spawn-started",
    label: "Spawn job started",
    by: "The conversations.spawn job's body, its first run (a retry keeps the first instant).",
  },
  {
    id: "prepare-child-started",
    label: "Checkout child started",
    by: "The worktree.prepare child process began (its process start), before it waits for a worktree-prepare slot and boots.",
  },
  {
    id: "prepare-booted",
    label: "Checkout child booted",
    by: "The child holds its slot and booted its plugin graph: its run body starts.",
  },
  {
    id: "prepare-ended",
    label: "Checkout ready",
    by: "The child's checkout and install finished (setupWorktree returned).",
  },
  {
    id: "agent-started",
    label: "Agent process started",
    by: "The agent process wrote `started` (its socket listens).",
  },
  {
    id: "cli-ready",
    label: "Claude CLI ready",
    by: "Claude Code answered its initialize (`ready`).",
  },
  {
    id: "prompt-typed",
    label: "Launch prompt typed",
    by: "The spawn job typed the launch's prompt (the oldest held turn) into the agent, once the workspace's prepare returned. Absent for a launch with nothing to type: its first token answers a message typed later.",
  },
  {
    id: "first-token",
    label: "First streamed token",
    by: "The first streamed frame of the model's first reply.",
  },
  {
    id: "first-message",
    label: "First complete message",
    by: "The first complete top-level assistant message.",
  },
] as const;

export type LaunchPhase = (typeof LAUNCH_PHASES)[number]["id"];

export const LAUNCH_PHASE_IDS = LAUNCH_PHASES.map((p) => p.id) as [
  LaunchPhase,
  ...LaunchPhase[],
];

/**
 * Every instant a record stamps: the request (the conversation's creation,
 * stamped by the spawn job from the sleep its process saw since — the row
 * itself holds only a wall instant), then each phase.
 */
export const LAUNCH_INSTANT_IDS = ["requested", ...LAUNCH_PHASE_IDS] as [
  LaunchInstant,
  ...LaunchInstant[],
];

/** The phases the agent process itself reports, through its events file. */
export const AGENT_LAUNCH_PHASES = [
  "agent-started",
  "cli-ready",
  "first-token",
  "first-message",
] as const satisfies readonly LaunchPhase[];
export type AgentLaunchPhase = (typeof AGENT_LAUNCH_PHASES)[number];

/** The start of the record: the request (`requestedAt`), or a phase. */
export type LaunchInstant = "requested" | LaunchPhase;

/**
 * A stretch of a launch, between two instants. Stats are taken per segment
 * (the end minus the start, on launches that have both), so a segment stays
 * measurable if a change reorders the phases — e.g. the agent starting while
 * the checkout still installs, where `prepare-ended → agent-started` goes
 * negative and `requested → agent-started` is the number that moved.
 */
export interface LaunchSegment {
  id: string;
  label: string;
  from: LaunchInstant;
  to: LaunchPhase;
  /** A sum of the segments above it, shown apart. */
  total?: true;
}

export const LAUNCH_SEGMENTS: readonly LaunchSegment[] = [
  {
    id: "queue",
    label: "Request → spawn job runs",
    from: "requested",
    to: "spawn-started",
  },
  {
    id: "child-start",
    label: "Spawn → checkout child started",
    from: "spawn-started",
    to: "prepare-child-started",
  },
  {
    id: "child-boot",
    label: "Child: slot wait + boot",
    from: "prepare-child-started",
    to: "prepare-booted",
  },
  {
    id: "checkout",
    label: "Child: checkout + install",
    from: "prepare-booted",
    to: "prepare-ended",
  },
  {
    id: "hand-off",
    label: "Checkout ready → agent started",
    from: "prepare-ended",
    to: "agent-started",
  },
  {
    id: "cli-init",
    label: "Claude CLI initialize",
    from: "agent-started",
    to: "cli-ready",
  },
  {
    id: "first-token",
    label: "CLI ready → first token",
    from: "cli-ready",
    to: "first-token",
  },
  {
    id: "model",
    label: "Prompt typed → first token",
    from: "prompt-typed",
    to: "first-token",
  },
  {
    id: "first-message",
    label: "First token → first message",
    from: "first-token",
    to: "first-message",
  },
  {
    id: "to-agent",
    label: "Request → agent started",
    from: "requested",
    to: "agent-started",
    total: true,
  },
  {
    id: "to-prompt",
    label: "Request → prompt typed",
    from: "requested",
    to: "prompt-typed",
    total: true,
  },
  {
    id: "to-first-token",
    label: "Request → first token",
    from: "requested",
    to: "first-token",
    total: true,
  },
  {
    id: "to-first-message",
    label: "Request → first message",
    from: "requested",
    to: "first-message",
    total: true,
  },
];

/**
 * The judgements of a launch (`judgeLaunch`): request → first token, and
 * request → the whole setup done. Each is filed at most once per launch
 * (`judgedChecks` on the record).
 */
export const LAUNCH_CHECK_IDS = ["first-token", "setup"] as const;
export type LaunchCheck = (typeof LAUNCH_CHECK_IDS)[number];
