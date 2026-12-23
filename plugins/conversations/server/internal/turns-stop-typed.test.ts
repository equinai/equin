/**
 * Stop while the turn typed into an idle agent has not been taken yet —
 * through the real `stopTurn` and turn ledger, over a throwaway database
 * standing in for the app's `db`, with a fake runtime as the agent.
 *
 * The bug this pins (2026-11-12, the Home tour's first-launch e2e, flaky): the
 * launch prompt is `typed` (the row already reads `working`) for the second
 * between the agent coming up and its CLI starting the turn. A Stop in that
 * window interrupted an agent running nothing — the sdk runtime's stop
 * answered "nothing to take back" — and the turn then ran in full, the Stop
 * lost. Now Stop waits for the agent to take the turn, then interrupts it.
 *
 * Requires the running embedded cluster — `./equin build` first.
 */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { sql } from "drizzle-orm";
import {
  DatabaseDriver,
  type DatabaseDriverImpl,
  type Db,
} from "@plugins/database/server";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { withHostServices } from "@plugins/framework/plugins/server-core/core/testing";
import { taskDerivedLayer } from "@plugins/tasks/plugins/tasks-core/server/testing";
import { FALLBACK_MODEL } from "@plugins/conversations/plugins/model-provider/core";
import {
  takenBackLaunchesSaying,
  findUserTurnSaying,
  transcriptUuidOfTurn,
  turnIdKind,
  type TurnId,
  type TurnKind,
} from "@plugins/conversations/plugins/turn-ledger/core";
import {
  citableTurns,
  confirmTurn,
  dropTypedTurns,
  recordUntypedDrafts,
} from "@plugins/conversations/plugins/turn-ledger/server";
import { registerPluginJobs } from "@plugins/infra/plugins/jobs/server/testing";
import { JobQueue } from "@plugins/infra/plugins/jobs/server";
import { settleJobQueue } from "@plugins/infra/plugins/jobs/plugins/in-process/server";
import { createInProcessQueue } from "@plugins/infra/plugins/jobs/plugins/in-process/server/testing";
import { partialFake } from "@plugins/framework/plugins/tooling/plugins/test-layout/core/testing";
import { Runtime, type ConversationRuntime } from "./runtime";
import { cutDraft } from "./turn-draft";
import {
  failUnansweredTurn,
  holdUnqueuedTurn,
  stopTurn,
  type StopTurnResult,
} from "./turns";

let t: TestDb;

setDefaultTimeout(120_000);

function throwawayDriver(database: Db): DatabaseDriverImpl {
  const unused = (what: string) => () => {
    throw new Error(`[turns-stop-typed test] ${what} is not used here`);
  };
  return {
    db: () => database,
    ready: async () => {},
    warmPool: async () => {},
    bootDdl: unused("bootDdl"),
    listen: unused("listen"),
    holdSchemaGeneration: unused("holdSchemaGeneration"),
    awaitGenerationsGone: unused("awaitGenerationsGone"),
    awaitOlderProcessesGone: unused("awaitOlderProcessesGone"),
    awaitDeploysSettled: unused("awaitDeploysSettled"),
    settleOwnerBoot: unused("settleOwnerBoot"),
    lastOwnerBoot: unused("lastOwnerBoot"),
  };
}

const withThrowaway = <T>(fn: () => Promise<T>): Promise<T> =>
  withHostServices(
    [DatabaseDriver.provide(throwawayDriver(t.db as unknown as Db))],
    fn,
  );

async function turnState(id: string): Promise<string | null> {
  const res = await t.db.execute<{ state: string }>(
    sql`SELECT state FROM conversation_turns WHERE id = ${id}`,
  );
  return res.rows[0]?.state ?? null;
}

/**
 * The agent: idle until it takes the typed turn (`take`), then running it;
 * `stop` records the turn's ledger state at the moment of the interrupt and,
 * like the sdk runtime, takes back a turn it was running with no reply.
 */
const agent = {
  conversationId: "",
  turnId: turnIdKind.mint() as TurnId,
  running: false,
  /** Other sends its CLI merged into that turn's line. */
  merged: [] as TurnId[],
  stateAtStop: null as string | null,
  /** Turns in its CLI's queue behind that one, oldest first. */
  queued: [] as TurnId[],
  /** Whether it had begun to reply: the stopped turn then stays. */
  replied: false,
  /** Whether its interrupt fails once the queue was given back. */
  interruptFails: false,
  /** Whether it never answers for its queue. */
  silent: false,
  /** What it was sent, in order. */
  sent: [] as string[],
  /** The relaunch failure the runtime's stop answers (null: it went through). */
  relaunchFailure: null as string | null,
  async take(): Promise<void> {
    this.running = true;
    await confirmTurn(
      this.conversationId,
      this.turnId,
      transcriptUuidOfTurn(this.turnId),
      new Date(),
    );
  },
};

const fakeRuntime = partialFake<ConversationRuntime>("ConversationRuntime", {
  id: "sdk",
  async inspect(ids: readonly string[]) {
    return new Map(
      ids.map((id) => [
        id,
        {
          kind: "live" as const,
          info: {
            workingOn: agent.running ? ("turn" as const) : null,
            dead: false,
            claudeSessionId: "session",
            statusWrittenAt: null,
          },
        },
      ]),
    );
  },
  async waitUntilReady() {
    return "ready" as const;
  },
  async send(_id, turn) {
    agent.sent.push(turn.text);
  },
  async isRunning() {
    return agent.relaunchFailure === null;
  },
  async stop(id, mayTakeBack) {
    agent.stateAtStop = await turnState(agent.turnId);
    if (!agent.running)
      return { returnedPromptUuids: [], relaunchFailure: null };
    agent.running = false;
    // As the consumer applies the agent's `turn_unqueued` lines.
    for (const turnId of agent.queued)
      await (agent.silent ? failUnansweredTurn : holdUnqueuedTurn)(
        id,
        turnId,
        new Date(),
      );
    agent.queued = [];
    if (agent.interruptFails) throw new Error("no result");
    if (agent.replied)
      return { returnedPromptUuids: [], relaunchFailure: null };
    const sends = [
      transcriptUuidOfTurn(agent.turnId),
      ...agent.merged.map(transcriptUuidOfTurn),
    ];
    if (!(await mayTakeBack(sends)))
      return { returnedPromptUuids: [], relaunchFailure: null };
    // The relaunch: whatever still sits in the old process's queue is lost.
    await dropTypedTurns(id, new Date());
    return {
      returnedPromptUuids: sends,
      relaunchFailure: agent.relaunchFailure,
    };
  },
});

beforeAll(async () => {
  t = await createMigratedTestDb({
    prefix: "turns_stop_typed_test",
    derived: taskDerivedLayer,
  });
  await Runtime.define(fakeRuntime).register();
  await registerPluginJobs({
    conversations: () => import("@plugins/conversations/server"),
  });
});

afterAll(async () => {
  await t.drop();
});

test("Stop waits for the agent to take the typed turn, then stops it and hands it back", async () => {
  const task = "task-stop-typed-1";
  const attempt = "att-stop-typed-1";
  const conv = "conv-stop-typed-1";
  const turnId = turnIdKind.mint();
  await t.db.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, rank, mandate_ref, author_kind)
    VALUES (${task}, ${task}, 'stop typed', 'a1', 'interactive', 'human')
  `);
  await t.db.execute(sql`
    INSERT INTO attempts (id, task_id, worktree_path)
    VALUES (${attempt}, ${task}, ${`/tmp/${attempt}`})
  `);
  await t.db.execute(sql`
    INSERT INTO conversations (id, attempt_id, status, runtime, model, launch_cause)
    VALUES (${conv}, ${attempt}, 'working', 'sdk', ${FALLBACK_MODEL}, 'direct')
  `);
  await t.db.execute(sql`
    INSERT INTO conversation_turns (id, conversation_id, kind, text, typed_text, state)
    VALUES (${turnId}, ${conv}, 'launch', 'the request', 'the request', 'typed')
  `);
  agent.conversationId = conv;
  agent.turnId = turnId;

  await withThrowaway(async () => {
    const stopping = stopTurn(conv);
    // The agent's CLI starts the turn a moment after Stop arrived.
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Stop is waiting: it has not interrupted the idle agent.
    expect(agent.stateAtStop).toBeNull();
    await agent.take();
    expect(await stopping).toEqual({
      text: "the request",
      relaunchFailure: null,
    });
  });
  // The interrupt came once the turn was running, never before.
  expect(agent.stateAtStop).toBe("accepted");
  expect(agent.running).toBe(false);
  expect(await turnState(turnId)).toBe("returned");
});

test("A relaunch that failed after the turn was taken back still returns its text, and says why", async () => {
  const task = "task-stop-typed-2";
  const attempt = "att-stop-typed-2";
  const conv = "conv-stop-typed-2";
  const turnId = turnIdKind.mint();
  await t.db.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, rank, mandate_ref, author_kind)
    VALUES (${task}, ${task}, 'stop relaunch failed', 'a1', 'interactive', 'human')
  `);
  await t.db.execute(sql`
    INSERT INTO attempts (id, task_id, worktree_path)
    VALUES (${attempt}, ${task}, ${`/tmp/${attempt}`})
  `);
  await t.db.execute(sql`
    INSERT INTO conversations (id, attempt_id, status, runtime, model, launch_cause)
    VALUES (${conv}, ${attempt}, 'working', 'sdk', ${FALLBACK_MODEL}, 'direct')
  `);
  await t.db.execute(sql`
    INSERT INTO conversation_turns (id, conversation_id, kind, text, typed_text, state)
    VALUES (${turnId}, ${conv}, 'turn', 'why no toast?', 'why no toast?', 'typed')
  `);
  agent.conversationId = conv;
  agent.turnId = turnId;
  agent.stateAtStop = null;
  agent.relaunchFailure =
    "The agent could not be restarted: Claude Code exited";
  await withThrowaway(async () => {
    await agent.take();
    expect(await stopTurn(conv)).toEqual({
      text: "why no toast?",
      relaunchFailure: "The agent could not be restarted: Claude Code exited",
    });
  });
  agent.relaunchFailure = null;
  // A defined end: the turn is returned, never left `accepted`.
  expect(await turnState(turnId)).toBe("returned");
});

/** A `working` conversation whose agent runs `turns`, merged into one line. */
async function runningTurns(
  name: string,
  turns: readonly { kind: TurnKind; text: string }[],
): Promise<{ conv: string; ids: TurnId[] }> {
  const [task, attempt, conv] = [`task-${name}`, `att-${name}`, `conv-${name}`];
  await t.db.execute(sql`
    INSERT INTO tasks (id, cluster_id, title, rank, mandate_ref, author_kind)
    VALUES (${task}, ${task}, ${name}, 'a1', 'interactive', 'human')
  `);
  await t.db.execute(sql`
    INSERT INTO attempts (id, task_id, worktree_path)
    VALUES (${attempt}, ${task}, ${`/tmp/${attempt}`})
  `);
  await t.db.execute(sql`
    INSERT INTO conversations (id, attempt_id, status, runtime, model, launch_cause)
    VALUES (${conv}, ${attempt}, 'working', 'sdk', ${FALLBACK_MODEL}, 'direct')
  `);
  const ids: TurnId[] = [];
  for (const { kind, text } of turns) {
    const id = turnIdKind.mint();
    ids.push(id);
    await t.db.execute(sql`
      INSERT INTO conversation_turns
        (id, conversation_id, kind, text, typed_text, state, prompt_uuid)
      VALUES (${id}, ${conv}, ${kind}, ${text}, ${text}, 'accepted',
              ${transcriptUuidOfTurn(id)})
    `);
  }
  agent.conversationId = conv;
  agent.turnId = ids[0]!;
  agent.merged = ids.slice(1);
  agent.running = true;
  return { conv, ids };
}

/**
 * {@link runningTurns} for one `running` turn, `queued` behind it in the CLI;
 * then Stop, and the flush it asks for. Answers what Stop gave back, what the
 * agent was sent after it, and the queued rows' states.
 */
async function stopWithQueue(
  name: string,
  running: { kind: TurnKind; text: string },
  queued: readonly { kind: TurnKind; text: string }[],
) {
  const { conv } = await runningTurns(name, [running]);
  const ids: TurnId[] = [];
  for (const [i, { kind, text }] of queued.entries()) {
    const id = turnIdKind.mint();
    ids.push(id);
    await t.db.execute(sql`
      INSERT INTO conversation_turns
        (id, conversation_id, kind, text, typed_text, state, created_at)
      VALUES (${id}, ${conv}, ${kind}, ${text}, ${text}, 'typed',
              now() - interval '1 minute' + ${i} * interval '1 second')
    `);
  }
  agent.queued = [...ids];
  agent.sent = [];
  const queue = createInProcessQueue();
  let result: StopTurnResult | Error;
  try {
    result = await withHostServices(
      [
        DatabaseDriver.provide(throwawayDriver(t.db as unknown as Db)),
        JobQueue.provide(queue),
      ],
      async () => {
        await queue.start();
        try {
          const stopped = await stopTurn(conv).catch((err: unknown) => {
            if (err instanceof Error) return err;
            throw err;
          });
          await settleJobQueue();
          return stopped;
        } finally {
          await queue.stop();
        }
      },
    );
  } finally {
    agent.replied = false;
    agent.interruptFails = false;
    agent.silent = false;
    agent.relaunchFailure = null;
  }
  const states = await Promise.all(ids.map(turnState));
  return { result, sent: agent.sent, states };
}

const REPORTS = [
  { kind: "event", text: "worker one reported" },
  { kind: "event", text: "worker two reported" },
] as const;

test("app messages queued behind the user's stopped turn are delivered, in order, once", async () => {
  expect(
    await stopWithQueue(
      "stop-queue-app",
      { kind: "turn", text: "mine" },
      REPORTS,
    ),
  ).toEqual({
    result: { text: "mine", relaunchFailure: null },
    sent: ["worker one reported", "worker two reported"],
    states: ["typed", "typed"],
  });
});

test("the user's message queued behind their stopped turn comes back with it", async () => {
  expect(
    await stopWithQueue("stop-queue-mine", { kind: "turn", text: "mine" }, [
      REPORTS[0],
      { kind: "turn", text: "and this" },
    ]),
  ).toEqual({
    result: { text: "mine\n\nand this", relaunchFailure: null },
    sent: ["worker one reported"],
    states: ["typed", "returned"],
  });
});

test("behind a turn that stays, every queued message goes on to the agent", async () => {
  agent.replied = true;
  expect(
    await stopWithQueue("stop-queue-replied", { kind: "turn", text: "mine" }, [
      { kind: "turn", text: "and this" },
      REPORTS[0],
    ]),
  ).toEqual({
    result: { text: null, relaunchFailure: null },
    sent: ["and this", "worker one reported"],
    states: ["typed", "typed"],
  });
});

test("an agent that could not be relaunched leaves them held for its next start", async () => {
  agent.relaunchFailure = "no agent";
  expect(
    await stopWithQueue(
      "stop-queue-down",
      { kind: "turn", text: "mine" },
      REPORTS,
    ),
  ).toEqual({
    result: { text: "mine", relaunchFailure: "no agent" },
    sent: [],
    states: ["held", "held"],
  });
});

test("messages an agent never answers for are failed with why, and not sent again", async () => {
  agent.silent = true;
  expect(
    await stopWithQueue(
      "stop-queue-silent",
      { kind: "turn", text: "mine" },
      REPORTS,
    ),
  ).toEqual({
    result: { text: "mine", relaunchFailure: null },
    sent: [],
    states: ["failed", "failed"],
  });
  const res = await t.db.execute<{ error: string }>(
    sql`SELECT DISTINCT error FROM conversation_turns WHERE conversation_id = 'conv-stop-queue-silent' AND state = 'failed'`,
  );
  expect(res.rows.map((row) => row.error)).toEqual([
    "the agent did not say whether it had read this message when it was stopped, so it was not sent again",
  ]);
});

test("a replayed withdrawal does not take back a turn sent again since", async () => {
  const { conv } = await runningTurns("stop-queue-replay", [
    { kind: "turn", text: "mine" },
  ]);
  const id = turnIdKind.mint();
  await t.db.execute(sql`
    INSERT INTO conversation_turns (id, conversation_id, kind, text, typed_text, state)
    VALUES (${id}, ${conv}, 'event', 'again', 'again', 'typed')
  `);
  await withThrowaway(() =>
    holdUnqueuedTurn(conv, id, new Date(Date.now() - 60_000)),
  );
  expect(await turnState(id)).toBe("typed");
});

test("a withdrawal replayed after a crash left its row held asks for the flush again", async () => {
  const { conv } = await runningTurns("stop-queue-crash", [
    { kind: "turn", text: "mine" },
  ]);
  agent.sent = [];
  const id = turnIdKind.mint();
  await t.db.execute(sql`
    INSERT INTO conversation_turns (id, conversation_id, kind, text, typed_text, state)
    VALUES (${id}, ${conv}, 'event', 'a report', 'a report', 'held')
  `);
  const queue = createInProcessQueue();
  await withHostServices(
    [
      DatabaseDriver.provide(throwawayDriver(t.db as unknown as Db)),
      JobQueue.provide(queue),
    ],
    async () => {
      await queue.start();
      try {
        await holdUnqueuedTurn(conv, id, new Date(Date.now() - 60_000));
        await settleJobQueue();
      } finally {
        await queue.stop();
      }
    },
  );
  expect(agent.sent).toEqual(["a report"]);
});

test("Stop waits for the turn the agent takes first, not for one behind it", async () => {
  const { conv, ids } = await runningTurns("stop-queue-idle", [
    { kind: "turn", text: "mine" },
  ]);
  agent.running = false;
  await t.db.execute(sql`
    UPDATE conversation_turns SET state = 'typed', prompt_uuid = NULL,
           created_at = now() - interval '1 minute' WHERE id = ${ids[0]!}
  `);
  await t.db.execute(sql`
    INSERT INTO conversation_turns (id, conversation_id, kind, text, typed_text, state)
    VALUES (${turnIdKind.mint()}, ${conv}, 'event', 'a report', 'a report', 'typed')
  `);
  await withThrowaway(async () => {
    const stopping = stopTurn(conv);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await agent.take();
    expect((await stopping).text).toBe("mine");
  });
}, 20_000);

test("a Stop that fails after the queue was given back still delivers it", async () => {
  agent.interruptFails = true;
  const { result, sent } = await stopWithQueue(
    "stop-queue-throws",
    { kind: "turn", text: "mine" },
    REPORTS,
  );
  expect(result).toBeInstanceOf(Error);
  expect(sent).toEqual(["worker one reported", "worker two reported"]);
});

test("an app message stays in the session: nothing in the composer, its row untouched", async () => {
  for (const kind of ["event", "compact", "answer"] as const) {
    const { conv, ids } = await runningTurns(`stop-keeps-${kind}`, [
      { kind, text: "a worker reported" },
    ]);
    await withThrowaway(async () => {
      expect(await stopTurn(conv)).toEqual({
        text: null,
        relaunchFailure: null,
      });
    });
    expect(await turnState(ids[0]!)).toBe("accepted");
  }
});

test("a wrap-up instruction is taken back, but is no draft", async () => {
  const { conv, ids } = await runningTurns("stop-push-and-exit", [
    { kind: "push-and-exit", text: "Push and close." },
  ]);
  await withThrowaway(async () => {
    expect((await stopTurn(conv)).text).toBeNull();
  });
  expect(await turnState(ids[0]!)).toBe("returned");
});

test("messages merged into one line come back together, unless one is the app's", async () => {
  const mine = await runningTurns("stop-merged-mine", [
    { kind: "turn", text: "first" },
    { kind: "turn", text: "second" },
  ]);
  await withThrowaway(async () => {
    expect((await stopTurn(mine.conv)).text).toBe("first\n\nsecond");
  });
  const mixed = await runningTurns("stop-merged-mixed", [
    { kind: "event", text: "a worker reported" },
    { kind: "turn", text: "and this" },
  ]);
  await withThrowaway(async () => {
    expect((await stopTurn(mixed.conv)).text).toBeNull();
  });
  for (const id of mixed.ids) expect(await turnState(id)).toBe("accepted");
});

test("a rewind hands back a message by its kind, not its line's text", async () => {
  const { ids } = await runningTurns("rewind-draft", [
    { kind: "turn", text: "my words" },
    { kind: "event", text: "a report" },
    { kind: "push-and-exit", text: "Push, then exit" },
  ]);
  const [mine, event, wrapUp] = ids.map(transcriptUuidOfTurn) as [
    string,
    string,
    string,
  ];
  const draft = (messageSends: string[]) => cut(messageSends, "the line");
  expect(await draft([mine])).toEqual({ text: "my words", untyped: [] });
  // A line the CLI merged the app's message into.
  expect((await draft([mine, event])).text).toBe("my words");
  expect(await draft([wrapUp])).toEqual({ text: "", untyped: [] });
  // No row stands for it (a question's answer, a swept row): the line's text,
  // of which nothing is known to be the user's.
  expect(await draft([crypto.randomUUID()])).toEqual({
    text: "the line",
    untyped: ["the line"],
  });
});

/** The draft of a cut at the message these sends wrote. */
const cut = (
  messageSends: string[],
  messageText: string,
  into: string | null = null,
) =>
  withThrowaway(() =>
    cutDraft({ messageSends, messageText, isAnswer: false }, into),
  );

const TEMPLATE = "Investigate the crash and fix the cause";

/** What quoting `words` as the user's finds in `conv`, with no typed record. */
const quoted = (conv: string, words: string) =>
  withThrowaway(async () => findUserSaid(conv, words));

async function findUserSaid(conv: string, words: string): Promise<boolean> {
  const turns = await citableTurns(conv);
  return (
    findUserTurnSaying(turns, words) !== null &&
    takenBackLaunchesSaying(turns, words).length === 0
  );
}

/** The user sends `text` from `conv`'s composer and the agent takes it. */
const sendFrom = (conv: string, text: string) =>
  t.db.execute(sql`
    INSERT INTO conversation_turns (id, conversation_id, kind, text, typed_text, state, prompt_uuid)
    VALUES (${turnIdKind.mint()}, ${conv}, 'turn', ${text}, ${text}, 'accepted', ${crypto.randomUUID()})
  `);

test("a fork from a launch prompt records it, so its words are not the user's when sent", async () => {
  const source = await runningTurns("fork-source", [
    { kind: "launch", text: TEMPLATE },
  ]);
  const { conv: fork } = await runningTurns("fork-of-launch", []);
  const draft = await cut([transcriptUuidOfTurn(source.ids[0]!)], TEMPLATE);
  expect(draft).toEqual({ text: TEMPLATE, untyped: [TEMPLATE] });
  await withThrowaway(async () => {
    await recordUntypedDrafts(fork, draft.untyped);
    // Said once, however often the same message is gone back to.
    await recordUntypedDrafts(fork, draft.untyped);
  });
  expect((await withThrowaway(() => citableTurns(fork))).length).toBe(1);

  await sendFrom(fork, `${TEMPLATE}, only on Safari please`);
  expect(await quoted(fork, "fix the cause")).toBe(false);
  expect(await quoted(fork, "only on Safari please")).toBe(true);
});

test("a fork from a message that repeats a launch prompt taken back carries that prompt's record", async () => {
  const source = await runningTurns("fork-resent", [
    { kind: "launch", text: TEMPLATE },
    { kind: "turn", text: `${TEMPLATE}, quickly` },
  ]);
  await t.db.execute(
    sql`UPDATE conversation_turns SET state = 'returned' WHERE id = ${source.ids[0]!}`,
  );
  expect(await cut([transcriptUuidOfTurn(source.ids[1]!)], "the line")).toEqual(
    { text: `${TEMPLATE}, quickly`, untyped: [TEMPLATE] },
  );
});

test("a rewind records only what its own ledger does not say", async () => {
  const source = await runningTurns("rewind-source", [
    { kind: "launch", text: TEMPLATE },
  ]);
  const line = [transcriptUuidOfTurn(source.ids[0]!)];
  // Its own launch prompt: the row itself becomes `returned`.
  expect((await cut(line, "the line", source.conv)).untyped).toEqual([]);
  // A fork's transcript holds its source's lines: rewound to one there, the
  // row is another conversation's.
  expect((await cut(line, "the line", "conv-a-fork")).untyped).toEqual([
    TEMPLATE,
  ]);
});

test("a question's answer goes back to its form, so nothing is recorded", async () => {
  const answer = { messageSends: [], messageText: "keep it", isAnswer: true };
  expect(await withThrowaway(() => cutDraft(answer, null))).toEqual({
    text: "keep it",
    untyped: [],
  });
});
