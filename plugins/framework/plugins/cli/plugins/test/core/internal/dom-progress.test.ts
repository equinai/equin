import { describe, expect, test } from "bun:test";
import {
  createDomProgress,
  formatDomProgress,
  parseDomProgress,
  STUCK_CPU_MS,
  type DomProgressStep,
} from "./dom-progress";
import { LOOP_STOPPED_AFTER_MS } from "./loop-heartbeat";

const line = (
  step: DomProgressStep,
  pid: number,
  file: string,
  cpuMs = 0,
): string => formatDomProgress({ step, pid, file, cpuMs });
const none = (): null => null;

describe("the DOM progress lines", () => {
  test("round-trip, and anything else throws", () => {
    const l = { step: "beat", pid: 7, cpuMs: 12, file: "a b.ts" } as const;
    expect(parseDomProgress(formatDomProgress(l).trimEnd())).toEqual(l);
    expect(() => parseDomProgress("nope 1 2 f")).toThrow("malformed");
    expect(() => parseDomProgress("start 1")).toThrow("malformed");
  });

  test("a line cut by a read is taken once whole", () => {
    const p = createDomProgress();
    const text = line("start", 1, "a") + line("end", 1, "a");
    p.feed(text.slice(0, -4), 0);
    expect(p.filesDone()).toBe(0);
    p.feed(text.slice(-4), 0);
    expect(p.filesDone()).toBe(1);
  });
});

describe("stuck", () => {
  test("a loop: CPU spent since the last line, whatever the clock says", () => {
    const p = createDomProgress();
    p.feed(line("start", 1, "a", 500) + line("loaded", 1, "a", 900), 0);
    expect(p.stuck(1, () => 900 + STUCK_CPU_MS - 1)).toEqual([]);
    expect(p.stuck(1, () => 900 + STUCK_CPU_MS)).toMatchObject([
      { pid: 1, file: "a", kind: "loop" },
    ]);
  });

  test("a starved worker is not a loop, and a beat resets its CPU", () => {
    const p = createDomProgress();
    p.feed(line("loaded", 1, "a"), 0);
    expect(p.stuck(LOOP_STOPPED_AFTER_MS - 1, () => 100)).toEqual([]);
    p.feed(line("beat", 1, "a", STUCK_CPU_MS), 5);
    expect(p.stuck(6, () => STUCK_CPU_MS + 1)).toEqual([]);
  });

  test("a file that never finishes loading, though its loop turns", () => {
    const p = createDomProgress();
    p.feed(line("start", 1, "a"), 0);
    p.feed(line("beat", 1, "a"), LOOP_STOPPED_AFTER_MS - 1);
    expect(p.stuck(LOOP_STOPPED_AFTER_MS, none)).toMatchObject([
      { file: "a", kind: "load" },
    ]);
  });

  test("a running file that beats is never stuck; one that stops is", () => {
    const p = createDomProgress();
    p.feed(line("loaded", 1, "a"), 0);
    p.feed(line("beat", 1, "a"), LOOP_STOPPED_AFTER_MS);
    expect(p.stuck(LOOP_STOPPED_AFTER_MS + 1, none)).toEqual([]);
    expect(p.stuck(2 * LOOP_STOPPED_AFTER_MS, none)).toMatchObject([
      { file: "a", kind: "silent" },
    ]);
  });

  test("an idle worker is not stuck, however long; one looping after its file is", () => {
    const p = createDomProgress();
    p.feed(line("start", 1, "a") + line("end", 1, "a", 10), 0);
    expect(p.stuck(10 * LOOP_STOPPED_AFTER_MS, () => 11)).toEqual([]);
    expect(p.stuck(1, () => 10 + STUCK_CPU_MS)).toMatchObject([
      { file: "a", kind: "loop" },
    ]);
  });

  test("a forgotten worker is judged no more", () => {
    const p = createDomProgress();
    p.feed(line("start", 1, "a"), 0);
    p.forget(1);
    expect(p.stuck(LOOP_STOPPED_AFTER_MS, none)).toEqual([]);
    expect(p.pids()).toEqual([]);
  });
});
