import { expect, test } from "bun:test";
import { hostRunResult, type HostRunEnd } from "./outcome";

const say = (end: HostRunEnd, over = {}) =>
  hostRunResult({
    end,
    minutes: 10,
    stoppedByUser: false,
    output: { text: "hello\n", cut: false },
    logPath: "/r/output.log",
    ...over,
  });
const ended = (over = {}): HostRunEnd => ({
  kind: "ended",
  outcome: { exitCode: 0, signal: null, timedOut: false, ...over },
});

test("each end says what is known of the work", () => {
  expect(say(ended())).toBe(
    "The command ended with exit code 0.\nIts output:\nhello",
  );
  expect(say(ended({ exitCode: 1 }))).toContain("exit code 1");
  expect(
    say(ended({ exitCode: 143, signal: "SIGTERM", timedOut: true })),
  ).toContain("limit of 10 min");
  expect(say({ kind: "lost" })).toContain("Check what it did");
  expect(say({ kind: "lost" }, { stoppedByUser: true })).toContain(
    "The user stopped",
  );
  // Nothing ran, whoever stopped it.
  expect(say({ kind: "never-started" }, { stoppedByUser: true })).toBe(
    "The command was never started: nothing ran.",
  );
});

test("a cut output says where the whole of it is; none is said", () => {
  expect(say(ended(), { output: { text: "end", cut: true } })).toContain(
    "/r/output.log",
  );
  expect(say(ended(), { output: { text: "", cut: false } })).toContain(
    "printed nothing",
  );
});
