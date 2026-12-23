import { clockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../core";
import { EMPTY_PROJECTION, reduceEvents } from "./reducer";

let t = 1_000;
const at = () => (t += 10);

const started = (seq: number, pid = 42): AgentEvent => ({
  seq,
  t: at(),
  kind: "agent",
  payload: {
    event: "started",
    pid,
    resume: null,
    resumeAt: null,
    fork: false,
    turnIds: true,
  },
});
/** A `started` from an agent started before turn ids (no `turnIds`). */
const startedLegacy = (seq: number, pid = 41): AgentEvent => ({
  seq,
  t: at(),
  kind: "agent",
  payload: { event: "started", pid, resume: null, resumeAt: null, fork: false },
});
const turnStarted = (
  seq: number,
  text: string,
  promptUuid: string,
  turnId: string | null = `turn-${promptUuid}`,
): AgentEvent => ({
  seq,
  t: at(),
  kind: "agent",
  payload: { event: "turn_started", turnId, promptUuid, text },
});
const sdk = (seq: number, payload: unknown): AgentEvent => ({
  seq,
  t: at(),
  kind: "sdk",
  payload,
});
const init = (seq: number, sid: string) =>
  sdk(seq, { type: "system", subtype: "init", session_id: sid });
const assistant = (seq: number, uuid: string) =>
  sdk(seq, {
    type: "assistant",
    uuid,
    parent_tool_use_id: null,
    message: { content: [] },
  });
const result = (seq: number) =>
  sdk(seq, { type: "result", subtype: "success" });

/** One whole turn: A answered, then B asked (and, by default, not answered yet). */
const stream: AgentEvent[] = [
  started(1),
  turnStarted(2, "remember APPLE", "p-a"),
  init(3, "sid-1"),
  assistant(4, "a-1"),
  result(5),
  turnStarted(6, "remember BANANA", "p-b"),
];

describe("reduceEvents", () => {
  test("records the account and a usage-limit stop until a turn runs past it", () => {
    const limited = sdk(4, {
      type: "assistant",
      uuid: "a-limit",
      parent_tool_use_id: null,
      error: "rate_limit",
      message: { content: [] },
    });
    const withAccount: AgentEvent = {
      seq: 1,
      t: at(),
      kind: "agent",
      payload: {
        event: "started",
        pid: 42,
        resume: null,
        resumeAt: null,
        fork: false,
        account: "acct-a",
      },
    };
    const head = [withAccount, turnStarted(2, "go", "p-a"), init(3, "sid-1")];
    const end = result(5);
    const hit = reduceEvents(EMPTY_PROJECTION, [...head, limited, end]);
    expect(hit.state.account).toBe("acct-a");
    // Stopped when the turn ended on it.
    expect(hit.state.stoppedAt).toEqual(new Date(end.t));
    expect(hit.state.stopError).toBe("rate_limit");

    const past = reduceEvents(hit.state, [turnStarted(6, "continue", "p-b")]);
    expect(past.state.stoppedAt).toBeNull();
    expect(past.state.stopError).toBeNull();

    // A restart runs no turn: the stop stays until one does.
    const restarted = reduceEvents(hit.state, [started(6)]);
    expect(restarted.state.stoppedAt).toEqual(new Date(end.t));
    expect(restarted.state.stopError).toBe("rate_limit");
    // An agent started before `started` named its account.
    expect(restarted.state.account).toBeNull();
  });

  test("a process that died mid-turn is an interrupted stop at the next start", () => {
    const head = [started(1), turnStarted(2, "go", "p-a"), init(3, "sid-1")];
    const mid = reduceEvents(EMPTY_PROJECTION, [...head, assistant(4, "a-1")]);
    expect(mid.state.working).toBe(true);
    // No `exited`, no `result`: the next line is a new process.
    const restart = started(5, 43);
    const after = reduceEvents(mid.state, [restart]);
    expect(after.state.working).toBe(false);
    expect(after.state.stoppedAt).toEqual(new Date(restart.t));
    expect(after.state.stopError).toBe("interrupted");
    // Resuming it runs a turn: no longer stopped.
    const resumed = reduceEvents(after.state, [
      turnStarted(6, "continue", "p-b"),
    ]);
    expect(resumed.state.stoppedAt).toBeNull();
    expect(resumed.state.stopError).toBeNull();
  });

  test("a process that died at rest, or exited, is no stop", () => {
    const head = [started(1), turnStarted(2, "go", "p-a"), init(3, "sid-1")];
    const done = reduceEvents(EMPTY_PROJECTION, [...head, result(4)]);
    expect(reduceEvents(done.state, [started(5)]).state.stoppedAt).toBeNull();
    const exited: AgentEvent = {
      seq: 4,
      t: at(),
      kind: "agent",
      payload: { event: "exited", reason: "shutdown" },
    };
    const gone = reduceEvents(EMPTY_PROJECTION, [...head, exited]);
    expect(reduceEvents(gone.state, [started(5)]).state.stoppedAt).toBeNull();
  });

  test("a stop already recorded for a lost process keeps its time and kind", () => {
    const head = [started(1), turnStarted(2, "go", "p-a")];
    const mid = reduceEvents(EMPTY_PROJECTION, head);
    const lostAt = new Date(5);
    const after = reduceEvents(
      { ...mid.state, stoppedAt: lostAt, stopError: "interrupted" },
      [started(3)],
    );
    expect(after.state.stoppedAt).toEqual(lostAt);
  });

  test("an API error the CLI goes on from is no stop", () => {
    // `Your computer went to sleep mid-response`: the CLI writes the notice
    // (stop reason `tool_use`), then runs the tools or asks again.
    const notice = (seq: number) =>
      sdk(seq, {
        type: "assistant",
        uuid: `a-${String(seq)}`,
        parent_tool_use_id: null,
        error: "server_error",
        message: { content: [] },
      });
    const toolResult = (seq: number) =>
      sdk(seq, {
        type: "user",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
      });
    const head = [started(1), turnStarted(2, "go", "p-a"), init(3, "sid-1")];

    // Mid-turn, the notice alone is not a stop yet.
    const pending = reduceEvents(EMPTY_PROJECTION, [...head, notice(4)]);
    expect(pending.state.stoppedAt).toBeNull();

    // Past it — a tool result, or a reply — then the turn ends: no stop.
    for (const after of [toolResult(5), assistant(5, "a-next")]) {
      const ran = reduceEvents(pending.state, [after, result(6)]);
      expect(ran.state.stoppedAt).toBeNull();
      expect(ran.state.stopError).toBeNull();
      expect(ran.state.turnError).toBeNull();
    }

    // Split across batches, a turn ending on it is still a stop.
    const ended = reduceEvents(pending.state, [result(5)]);
    expect(ended.state.stopError).toBe("server_error");
    expect(ended.state.turnError).toBeNull();
  });

  test("any API error stops the turn, a sub-agent's does not", () => {
    const failed = (seq: number, parent: string | null) =>
      sdk(seq, {
        type: "assistant",
        uuid: `a-${String(seq)}`,
        parent_tool_use_id: parent,
        error: "server_error",
        message: { content: [] },
      });
    const head = [started(1), turnStarted(2, "go", "p-a"), init(3, "sid-1")];
    const sub = reduceEvents(EMPTY_PROJECTION, [
      ...head,
      failed(4, "toolu_1"),
      result(5),
    ]);
    expect(sub.state.stoppedAt).toBeNull();

    const hit = reduceEvents(EMPTY_PROJECTION, [
      ...head,
      failed(4, null),
      result(5),
    ]);
    expect(hit.state.stopError).toBe("server_error");
    expect(hit.state.stoppedAt).not.toBeNull();
  });

  test("projects session, busy/idle and the latest prompt", () => {
    const { state, effects } = reduceEvents(EMPTY_PROJECTION, stream);
    expect(state).toMatchObject({
      cursorSeq: 6,
      sessionId: "sid-1",
      working: true,
      agentPid: 42,
      lastPromptUuid: "p-b",
      turnReplied: false,
    });
    expect(effects.filter((e) => e.kind === "prompt-submitted")).toHaveLength(
      2,
    );
  });

  test("a result ends the turn; an assistant reply means it stays on Stop", () => {
    const { state } = reduceEvents(EMPTY_PROJECTION, [
      ...stream,
      assistant(7, "a-2"),
      result(8),
    ]);
    expect(state.working).toBe(false);
    expect(state.turnReplied).toBe(true);
  });

  test("a sub-agent's assistant message is not the turn's reply", () => {
    const { state } = reduceEvents(EMPTY_PROJECTION, [
      ...stream,
      sdk(7, { type: "assistant", uuid: "sub", parent_tool_use_id: "toolu_1" }),
    ]);
    expect(state.turnReplied).toBe(false);
  });

  test("replay from a cursor applies only the lines after it, once", () => {
    const first = reduceEvents(EMPTY_PROJECTION, stream.slice(0, 4));
    // The backend restarts and re-reads the whole file: the applied half is skipped.
    const second = reduceEvents(first.state, stream);
    expect(second.state.cursorSeq).toBe(6);
    expect(second.gaps).toEqual([]);
    expect(second.effects).toEqual([
      {
        kind: "prompt-submitted",
        turnId: "turn-p-b",
        promptUuid: "p-b",
        at: expect.any(Date),
      },
    ]);
    // Replaying again changes nothing.
    const third = reduceEvents(second.state, stream);
    expect(third.state).toEqual(second.state);
    expect(third.effects).toEqual([]);
  });

  test("a turn the agent took carries its ledger id and transcript uuid", () => {
    const { effects } = reduceEvents(EMPTY_PROJECTION, stream.slice(0, 2));
    expect(effects.filter((e) => e.kind !== "launch-phase")).toEqual([
      { kind: "turns-dropped", at: new Date(stream[0]!.t) },
      {
        kind: "prompt-submitted",
        turnId: "turn-p-a",
        promptUuid: "p-a",
        at: new Date(stream[1]!.t),
      },
    ]);
  });

  test("a turn the CLI gave back unread is an effect, before its exit drops the rest", () => {
    const at = new Date(1_000);
    const { effects, cursorOnly } = reduceEvents(EMPTY_PROJECTION, [
      {
        seq: 1,
        t: at.getTime(),
        kind: "agent",
        payload: { event: "turn_unqueued", turnId: "turn-q" },
      },
      {
        seq: 2,
        t: at.getTime(),
        kind: "agent",
        payload: { event: "turn_unanswered", turnId: "turn-r" },
      },
      {
        seq: 3,
        t: at.getTime(),
        kind: "agent",
        payload: { event: "exited", reason: "shutdown command" },
      },
    ]);
    expect(effects).toEqual([
      { kind: "turn-unqueued", turnId: "turn-q", at },
      { kind: "turn-unanswered", turnId: "turn-r", at },
      { kind: "turns-dropped", at },
    ]);
    expect(cursorOnly).toBe(false);
  });

  test("an agent started before turn ids: its id-less launch turn is matched by text", () => {
    const { state, effects } = reduceEvents(EMPTY_PROJECTION, [
      startedLegacy(1),
      turnStarted(2, "launch prompt", "p-l", null),
      // A turn the new backend sent it: the old agent echoes the id.
      turnStarted(3, "follow-up", "p-f", "turn-f"),
    ]);
    expect(state.turnIds).toBe(false);
    expect(
      effects.filter((e) => e.kind !== "launch-phase").map((e) => e.kind),
    ).toEqual([
      "turns-dropped",
      "prompt-submitted-by-text",
      "prompt-submitted",
    ]);
  });

  test("an id-less turn from an agent that puts ids on every turn is reported, not matched", () => {
    const { state, effects } = reduceEvents(EMPTY_PROJECTION, [
      startedLegacy(1),
      // Relaunched under the new protocol: the new process's `started` says so.
      started(2),
      turnStarted(3, "where from?", "p-x", null),
    ]);
    expect(state.turnIds).toBe(true);
    expect(
      effects.filter(
        (e) => e.kind !== "turns-dropped" && e.kind !== "launch-phase",
      ),
    ).toEqual([
      {
        kind: "turn-without-id",
        seq: 3,
        promptUuid: "p-x",
        text: "where from?",
      },
    ]);
  });

  test("a process's launch phases are effects carrying its pid and its clocks", () => {
    const sleep = (asleepMs: number) => ({ boot: "B", asleepMs });
    const events: AgentEvent[] = [
      // An agent from before sleep stamps: its line has wall time only.
      started(1, 7),
      {
        seq: 2,
        t: at(),
        kind: "agent",
        payload: { event: "ready", cliVersion: "2" },
        sleep: sleep(10),
      },
      {
        seq: 3,
        t: at(),
        kind: "agent",
        payload: { event: "first_token" },
        sleep: sleep(7_000),
      },
      {
        seq: 4,
        t: at(),
        kind: "agent",
        payload: { event: "first_message" },
        sleep: null,
      },
    ];
    const { effects } = reduceEvents(EMPTY_PROJECTION, events);
    expect(effects.filter((e) => e.kind === "launch-phase")).toEqual(
      (
        ["agent-started", "cli-ready", "first-token", "first-message"] as const
      ).map((phase, i) => {
        const e = events[i]!;
        return {
          kind: "launch-phase",
          phase,
          pid: 7,
          at: clockStamp(e.t, "sleep" in e ? (e.sleep ?? null) : null),
        };
      }),
    );
  });

  test("a batch that moves only the cursor says so; one that moves anything else does not", () => {
    const opened = reduceEvents(EMPTY_PROJECTION, stream.slice(0, 4)).state;
    expect(opened.turnReplied).toBe(true);
    // A further reply and a tool result in the same turn: cursor only.
    const quiet = reduceEvents(opened, [
      assistant(5, "a-2"),
      sdk(6, {
        type: "user",
        uuid: "u-1",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
      }),
    ]);
    expect(quiet.cursorOnly).toBe(true);
    expect(quiet.state.cursorSeq).toBe(6);
    // Read again from the cursor before them, they change nothing more.
    expect(reduceEvents(opened, [assistant(5, "a-2")]).state).toEqual({
      ...opened,
      cursorSeq: 5,
    });
    // The turn ending moves `working`.
    expect(reduceEvents(quiet.state, [result(7)]).cursorOnly).toBe(false);
    // A line with an effect (a new turn) is never cursor-only.
    const turn = reduceEvents(quiet.state, [turnStarted(7, "x", "p-x")]);
    expect(turn.effects.length).toBeGreaterThan(0);
    expect(turn.cursorOnly).toBe(false);
    // Nor is a gap, even when the lines past it move nothing else.
    expect(reduceEvents(opened, [assistant(9, "a-9")]).cursorOnly).toBe(false);
    // Nothing read: nothing moved.
    expect(reduceEvents(opened, []).cursorOnly).toBe(true);
  });

  test("cursor-only batches held unwritten replay from the stored cursor to the same state, with nothing to do", () => {
    // The stored row: the projection after the turn's first reply.
    const stored = reduceEvents(EMPTY_PROJECTION, stream.slice(0, 4)).state;
    const quietLines = [
      assistant(5, "a-2"),
      assistant(6, "a-3"),
      sdk(7, {
        type: "user",
        uuid: "u-1",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
      }),
      assistant(8, "a-4"),
    ];
    // Applied live in three batches, each cursor-only, so none was written.
    let live = stored;
    for (const batch of [
      quietLines.slice(0, 1),
      quietLines.slice(1, 3),
      quietLines.slice(3),
    ]) {
      const r = reduceEvents(live, batch);
      expect(r.cursorOnly).toBe(true);
      live = r.state;
    }
    // A restart reads them all again on top of the stored row, in one batch.
    const replay = reduceEvents(stored, quietLines);
    expect(replay.state).toEqual(live);
    expect(replay.effects).toEqual([]);
    expect(replay.cursorOnly).toBe(true);
  });

  test("a seq jump past the cursor is reported as a gap, then applied", () => {
    const first = reduceEvents(EMPTY_PROJECTION, stream.slice(0, 2));
    // Lines 3–5 were rotated out of every kept generation before this read.
    const { state, gaps } = reduceEvents(first.state, stream.slice(5));
    expect(gaps).toEqual([{ from: 3, to: 5 }]);
    expect(state.cursorSeq).toBe(6);
    expect(state.lastPromptUuid).toBe("p-b");
  });

  test("questions: registered on request, retired when withdrawn, kept when answered", () => {
    const request: AgentEvent = {
      seq: 7,
      t: at(),
      kind: "permission_request",
      payload: {
        requestId: "r-1",
        toolUseId: "toolu_q",
        toolName: "AskUserQuestion",
        input: { questions: [] },
      },
    };
    const asked = reduceEvents(EMPTY_PROJECTION, [...stream, request]);
    expect(asked.state.openRequestId).toBe("r-1");
    expect(asked.effects.at(-1)).toEqual({
      kind: "question",
      request: request.payload,
      pid: 42,
    });

    const resolved = (outcome: "answered" | "aborted"): AgentEvent => ({
      seq: 8,
      t: at(),
      kind: "permission_resolved",
      payload: { requestId: "r-1", toolUseId: "toolu_q", outcome },
    });
    const answered = reduceEvents(asked.state, [resolved("answered")]);
    expect(answered.state.openRequestId).toBeNull();
    expect(answered.effects).toEqual([]);
    const aborted = reduceEvents(asked.state, [resolved("aborted")]);
    expect(aborted.effects).toEqual([
      { kind: "question-closed", toolUseId: "toolu_q", outcome: "aborted" },
    ]);
  });

  test("the process exiting ends the turn and retires its open question", () => {
    const { state, effects } = reduceEvents(EMPTY_PROJECTION, [
      ...stream,
      {
        seq: 7,
        t: at(),
        kind: "permission_request",
        payload: {
          requestId: "r",
          toolUseId: "tq",
          toolName: "AskUserQuestion",
          input: {},
        },
      },
      {
        seq: 8,
        t: at(),
        kind: "agent",
        payload: { event: "exited", reason: "x" },
      },
    ]);
    expect(state).toMatchObject({
      working: false,
      agentPid: null,
      openRequestId: null,
    });
    expect(effects.at(-1)).toEqual({
      kind: "question-closed",
      toolUseId: "tq",
      outcome: "aborted",
    });
    // A turn still in the dead CLI's queue never runs: the ledger fails it.
    expect(effects).toContainEqual({
      kind: "turns-dropped",
      at: expect.any(Date),
    });
  });

  test("background tasks keep the count the CLI last reported; an exit clears it", () => {
    const bg = (seq: number, n: number) =>
      sdk(seq, {
        type: "system",
        subtype: "background_tasks_changed",
        tasks: Array.from({ length: n }, (_, i) => ({ task_id: `t-${i}` })),
      });
    const { state } = reduceEvents(EMPTY_PROJECTION, [
      ...stream.slice(0, 3),
      bg(4, 1),
      bg(5, 2),
      result(6),
    ]);
    expect(state).toMatchObject({ working: false, backgroundTasks: 2 });
    const exited = reduceEvents(state, [
      {
        seq: 7,
        t: at(),
        kind: "agent",
        payload: { event: "exited", reason: "x" },
      },
    ]);
    expect(exited.state.backgroundTasks).toBe(0);
  });

  test("a turn the CLI starts by itself (no turn_started) opens on its init", () => {
    const { state } = reduceEvents(EMPTY_PROJECTION, [
      ...stream.slice(0, 5),
      sdk(6, { type: "system", subtype: "task_notification", task_id: "t-0" }),
      init(7, "sid-1"),
      assistant(8, "a-2"),
    ]);
    expect(state.working).toBe(true);
    const ended = reduceEvents(state, [result(9)]);
    expect(ended.state.working).toBe(false);
  });

  test("a background task finishing at rest opens the turn the CLI starts for it, before its tasks drop to zero", () => {
    // conv-1793316442-7h9yh2, 2026-10-30 13:18:01: task_notification,
    // background_tasks_changed (0), then init ~330 ms later — the projection
    // read idle in between, and a watch went quiet on it.
    const bg = (seq: number, n: number) =>
      sdk(seq, {
        type: "system",
        subtype: "background_tasks_changed",
        tasks: Array.from({ length: n }, (_, i) => ({ task_id: `t-${i}` })),
      });
    const resting = reduceEvents(EMPTY_PROJECTION, [
      ...stream.slice(0, 3),
      bg(4, 1),
      result(5),
    ]).state;
    expect(resting).toMatchObject({ working: false, backgroundTasks: 1 });
    const notified = reduceEvents(resting, [
      sdk(6, { type: "system", subtype: "task_notification", task_id: "t-0" }),
      bg(7, 0),
    ]).state;
    expect(notified).toMatchObject({ working: true, backgroundTasks: 0 });
    const ran = reduceEvents(notified, [init(8, "sid-1"), result(9)]).state;
    expect(ran.working).toBe(false);
  });

  test("a background task finishing mid-turn leaves the running turn as it is", () => {
    const mid = reduceEvents(EMPTY_PROJECTION, stream.slice(0, 3)).state;
    const statusAt = mid.statusAt;
    const { state } = reduceEvents(mid, [
      sdk(4, { type: "system", subtype: "task_notification", task_id: "t-0" }),
    ]);
    expect(state).toMatchObject({ working: true, statusAt });
  });

  test("a new process drops the turns typed into its predecessor, even one that died without `exited`", () => {
    const { effects } = reduceEvents(EMPTY_PROJECTION, [started(1)]);
    expect(effects).toContainEqual({
      kind: "turns-dropped",
      at: expect.any(Date),
    });
  });

  test("a read system event that does not parse is reported, skipped, and does not stall the stream", () => {
    const { state, malformed } = reduceEvents(EMPTY_PROJECTION, [
      ...stream.slice(0, 3),
      sdk(4, {
        type: "system",
        subtype: "background_tasks_changed",
        tasks: "oops",
      }),
      sdk(5, { type: "system", subtype: "init", session_id: 7 }),
      result(6),
    ]);
    expect(malformed.map((m) => [m.seq, m.event])).toEqual([
      [4, "system/background_tasks_changed"],
      [5, "system/init"],
    ]);
    expect(state).toMatchObject({
      cursorSeq: 6,
      sessionId: "sid-1",
      backgroundTasks: 0,
      working: false,
    });
  });

  test("a stalled exit is reported once, after the exit it follows", () => {
    const stalled: AgentEvent = {
      seq: 8,
      t: at(),
      kind: "agent",
      payload: {
        event: "exit_stalled",
        trigger: "exit-returned",
        reason: "shutdown command",
        stage: "process.exit",
        runtime: "bun 1.4.3",
        cli: { pid: 7, exitCode: null, signalCode: null },
        samplePath: "/tmp/exit-stall-1.txt",
        sampleError: null,
      },
    };
    const exited: AgentEvent = {
      seq: 7,
      t: at(),
      kind: "agent",
      payload: { event: "exited", reason: "shutdown command" },
    };
    const first = reduceEvents(EMPTY_PROJECTION, [...stream, exited, stalled]);
    expect(first.stalls).toMatchObject([
      { seq: 8, trigger: "exit-returned", stage: "process.exit" },
    ]);
    expect(first.state).toMatchObject({ cursorSeq: 8, agentPid: null });
    // Replayed from the cursor: not reported again.
    expect(reduceEvents(first.state, [stalled]).stalls).toEqual([]);
  });

  test("records only a batch's latest context reading; a bad or failed one is reported", () => {
    const usage = (total: number) => ({
      model: "test-model",
      totalTokens: total,
      rawMaxTokens: 200_000,
      isAutoCompactEnabled: true,
      categories: [{ name: "Messages", tokens: total, kind: "used" }],
      memoryFiles: [],
      mcpTools: [],
      extraFieldTheSdkAdded: 1,
    });
    const reading = (seq: number, u: unknown): AgentEvent => ({
      seq,
      t: at(),
      kind: "agent",
      payload: { event: "context_usage", usage: u },
    });
    const { effects, malformed } = reduceEvents(EMPTY_PROJECTION, [
      ...stream.slice(0, 2),
      reading(3, usage(1_000)),
      result(4),
      reading(5, usage(2_000)),
      reading(6, { totalTokens: "lots" }),
      {
        seq: 7,
        t: at(),
        kind: "agent",
        payload: { event: "context_usage_failed", error: "CLI gone" },
      },
    ]);
    const measured = effects.filter((x) => x.kind === "context-measured");
    expect(measured).toHaveLength(1);
    expect(measured[0]).toMatchObject({
      usage: { totalTokens: 2_000, rawMaxTokens: 200_000 },
    });
    expect(measured[0]).not.toHaveProperty("usage.extraFieldTheSdkAdded");
    expect(malformed.map((m) => [m.seq, m.event])).toEqual([
      [6, "agent/context_usage"],
    ]);
    expect(effects).toContainEqual({
      kind: "context-unmeasured",
      seq: 7,
      error: "CLI gone",
    });
  });
  test("a sandbox refusal is a reported effect", () => {
    const { effects, malformed } = reduceEvents(EMPTY_PROJECTION, [
      started(1),
      {
        seq: 2,
        t: at(),
        kind: "agent",
        payload: {
          event: "sandbox_refused",
          command: "mkdir ~/x",
          paths: ["/h/u/x"],
          place: "~",
          line: "mkdir: /h/u/x: Operation not permitted",
        },
      },
    ]);
    expect(malformed).toEqual([]);
    expect(effects).toContainEqual({
      kind: "sandbox-refused",
      seq: 2,
      command: "mkdir ~/x",
      paths: ["/h/u/x"],
      place: "~",
      line: "mkdir: /h/u/x: Operation not permitted",
    });
  });

  test("a display name the launcher could not set is a reported effect", () => {
    const { effects, malformed } = reduceEvents(EMPTY_PROJECTION, [
      started(1),
      {
        seq: 2,
        t: at(),
        kind: "agent",
        payload: {
          event: "display_name_unset",
          cause: "other-name",
          expected: "equin · conv-1",
          registered: "claude",
          detail: null,
        },
      },
    ]);
    expect(malformed).toEqual([]);
    expect(effects).toContainEqual({
      kind: "display-name-unset",
      seq: 2,
      cause: "other-name",
      expected: "equin · conv-1",
      registered: "claude",
      detail: null,
    });
  });
});
