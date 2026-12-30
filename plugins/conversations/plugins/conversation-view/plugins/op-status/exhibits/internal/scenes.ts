import type {
  OpRow,
  UsualDurations,
} from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import type { RunningJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";
import {
  opInFlight,
  type OpInFlightSpec,
} from "../../web/internal/op-in-flight";

// The prototype's scenes (proto-1798020343-95lt6f: BUSY, SMALL and
// their background), as the ops and jobs that make them, at one fixed instant.
// The words, order and bars are the panel's own.

export const SCENE_NOW = Date.parse("2026-12-22T10:00:00.000Z");

/** Whose panel it is: the conversation in this checkout. */
export const SELF_SLUG = "att-mine";

export interface Scene {
  ops: OpRow[];
  jobs: RunningJob[];
  ownOpId: string;
}

const phases = (ms: Record<string, number>) =>
  Object.entries(ms).map(([id, seconds]) => ({ id, ownMs: seconds * 1000 }));

export const SCENE_USUAL: UsualDurations = {
  kinds: [
    {
      kind: "push",
      totalMs: 90_000,
      phases: phases({
        prepare: 4,
        wait: 0,
        rebase: 14,
        checks: 46,
        publish: 6,
      }),
    },
    {
      kind: "build",
      totalMs: 240_000,
      phases: phases({ wait: 0, generate: 21, check: 48, bundle: 38, deploy: 9 }), // prettier-ignore
    },
  ],
};

export const SCENE_TITLES: Record<string, string> = {
  [SELF_SLUG]: "Turn off the affected-tests gate in push",
  "att-holder": "Bump the Claude Agent SDK so Opus 5.6 is discovered",
  "att-q2": "Sandboxed agents get their browser from the backend",
  "att-prep": "Fix 62 type errors under TypeScript 7.1",
  "att-build": "Mail list jumps when a row is pressed",
  "att-check": "Places pins keep their colour when zooming",
  "att-test2": "Scrollbars follow the theme in every app",
  "att-e2e": "Compare Flashcards with its prototype",
  "att-script": "Measure how long a release takes",
  "att-test": "Tests never write to the real data folder",
};

const op = (
  slug: string,
  spec: DistributiveOmit<OpInFlightSpec, "opId" | "slug">,
) =>
  // prettier-ignore
  opInFlight(SCENE_NOW, { opId: `op-${slug}`, slug, ...spec });
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

const HOLDER = op("att-holder", {
  kind: "push",
  phases: [4, 26, 38, 611],
  progress: { done: 219, total: 242 },
});
const MINE = op(SELF_SLUG, { kind: "push", phases: [5, 433] });
const OTHERS: OpRow[] = [
  op("att-q2", { kind: "push", phases: [93, 212] }),
  op("att-prep", { kind: "push", phases: [341] }),
  op("att-build", { kind: "build", phases: [47, 25, 52, 14] }),
  op("att-check", {
    kind: "check",
    waited: 8,
    ran: 33,
    progress: { done: 29, total: 41 },
  }),
  op("att-test2", {
    kind: "test",
    waited: 21,
    ran: 148,
    progress: { done: 212, total: 318 },
  }),
  op("att-e2e", {
    kind: "e2e",
    waited: 0,
    ran: 462,
    subject:
      "plugins/apps/plugins/prototypes/plugins/compare/e2e/compare-diff.ts",
  }),
  op("att-test", { kind: "test", waited: 164 }),
];
const IDLE_RUN = op("main", {
  kind: "test",
  waited: 0,
  ran: 116,
  progress: { done: 9, total: 24 },
  opportunistic: true,
});

/** What main's own backend and gateway run: nobody's work. */
const OWN_RUNS = [
  op(MAIN_WORKTREE_NAME, {
    kind: "build",
    phases: [2, 31, 44],
    startedBy: "equin",
    progress: { done: 88, total: 243 },
  }),
  op(`${MAIN_WORKTREE_NAME}-budget`, {
    kind: "e2e",
    waited: 0,
    ran: 21,
    startedBy: "equin",
    subject:
      "plugins/apps/plugins/desktop/plugins/fullscreen-budget/e2e/fullscreen-switch-budget.ts",
  }),
];

const job = (title: string, doing: string, seconds: number): RunningJob => ({
  id: title,
  title,
  doing,
  startedAt: new Date(SCENE_NOW - seconds * 1000),
});
const JOBS = [
  job("Copy the database for a new agent", "Copying", 17),
  job("Prepare a spare worktree", "Installing", 12),
];

const ownOpId = MINE.opId;

/** An ordinary busy moment: a late push landing, this one next. */
export const BUSY: Scene = {
  ops: [HOLDER, MINE, ...OTHERS, IDLE_RUN, ...OWN_RUNS],
  jobs: JOBS,
  ownOpId,
};

const SCRIPT = op("att-script", { kind: "script", waited: 0, ran: 47 });

/** Every section has a row: what is neither a build, a check nor a test too. */
export const ALL_SECTIONS: Scene = { ...BUSY, ops: [...BUSY.ops, SCRIPT] };

/** More than a screen can hold: a machine shared by many agents. */
export const CROWDED: Scene = {
  ...ALL_SECTIONS,
  ops: [
    ...ALL_SECTIONS.ops,
    ...(["build", "check", "test"] as const).flatMap((kind) =>
      Array.from({ length: 6 }, (_, i) =>
        op(`att-${kind}-${i}`, { kind, waited: 9, ran: 20 + 7 * i }),
      ),
    ),
  ],
};

/** One activity per case a row's tooltip tells apart. */
export const TOLD: Scene = {
  ops: [
    op("att-holder", { kind: "push", phases: [1, 0, 22, 16] }),
    op("att-q2", { kind: "push", phases: [4, 251] }),
    MINE,
    ...OTHERS.filter((o) => o.opId !== "op-att-q2"),
    IDLE_RUN,
    ...OWN_RUNS,
  ],
  jobs: JOBS.slice(0, 1),
  ownOpId,
};

/** A push far past its usual checks: only one can hold the queue. */
export const TOLD_SLOW: Scene = { ops: [HOLDER], jobs: [], ownOpId };

/** Two short runs of this conversation, and little else. */
export const SMALL: Scene = {
  ops: [
    op(SELF_SLUG, { kind: "e2e", waited: 0, ran: 8 }),
    // prettier-ignore
    opInFlight(SCENE_NOW, { opId: "op-mine-test", slug: SELF_SLUG, kind: "test", waited: 0, ran: 7, progress: { done: 0, total: 1 } }),
  ],
  jobs: [job("Remove old agent checkouts", "Removing", 11)],
  ownOpId,
};

/** Nothing else runs, and this push is landing. */
export const CALM: Scene = {
  ops: [op(SELF_SLUG, { kind: "push", phases: [4, 0, 13, 21] })],
  jobs: [],
  ownOpId,
};

/** This conversation builds. */
export const OWN_BUILD: Scene = {
  ops: [
    HOLDER,
    op(SELF_SLUG, { kind: "build", phases: [47, 25, 52, 14] }),
    ...OTHERS.filter((o) => o.kind !== "build"),
  ],
  jobs: [],
  ownOpId,
};

/** This conversation waits to test: an op without phases. */
export const OWN_TEST: Scene = {
  ops: [
    ...OTHERS.filter((o) => o.opId !== "op-att-test"),
    op(SELF_SLUG, { kind: "test", waited: 164 }),
  ],
  jobs: [],
  ownOpId,
};

/** A push from an older CLI: it runs, and where it is cannot be said. */
export const OWN_UNTOLD: Scene = {
  ops: [op(SELF_SLUG, { kind: "push", waited: 40, ran: 25 })],
  jobs: [],
  ownOpId,
};
