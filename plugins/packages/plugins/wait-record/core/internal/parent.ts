import { connect, type Socket } from "node:net";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import type { ChildCount, ChildLine } from "./protocol";
import {
  createSlowSpans,
  type SlowSpan,
  type SlowSpanSink,
} from "./slow-spans";
import { createSlowWaits } from "./slow-waits";
import { UNRECORDED, type WaitRecorder } from "./wait";

/** The most steps one process reports; a check pass names three at most. */
const MAX_SLOW_STEPS = 20;

/**
 * The operation that started this process, for work of its own this process
 * does: a build's or a push's check pass. No method throws, and none reports
 * anything once that operation is gone.
 */
export interface ParentOp {
  /**
   * How far the counted work has got. It stops showing when this process ends.
   */
  count(count: ChildCount): void;
  /** Steps it reports once they last `minMs`; begun and ended by the caller. */
  slowSteps(minMs: number): (name: string) => SlowSpan;
}

interface Reporting {
  path: string;
  waits: WaitRecorder;
  op: ParentOp;
}

let reporting: Reporting | null = null;

/**
 * The operation this process runs inside (`serveChildReports`, named by the
 * env), or `null` when there is none. It connects at the first thing worth
 * reporting, so a process with nothing to say opens nothing.
 */
function parent(): Reporting | null {
  const path = readEnv("OP_WAITS");
  if (path === undefined) return null;
  if (reporting?.path !== path) reporting = reportTo(path);
  return reporting;
}

/** The recorder that reports this process's waits to its parent operation. */
export const parentWaits = (): WaitRecorder | null => parent()?.waits ?? null;

export const parentOp = (): ParentOp | null => parent()?.op ?? null;

function reportTo(path: string): Reporting {
  let socket: Socket | null = null;
  let gone = false;
  let lastId = 0;
  const send = (line: ChildLine): void => {
    if (gone) return;
    if (socket === null) {
      socket = connect(path);
      // Reporting must not keep a finished process alive.
      socket.unref();
      // Expected, and not a fault of this process: the operation ended first
      // and took its socket along. What this process does then belongs to
      // nobody.
      socket.on("error", () => {
        gone = true;
      });
    }
    socket.write(`${JSON.stringify(line)}\n`);
  };
  const sinkOf =
    (start: (id: number, words: string, atMs: number) => ChildLine) =>
    (words: string, atMs: number): ReturnType<SlowSpanSink> => {
      const id = ++lastId;
      send(start(id, words, atMs));
      return (durationMs) => send({ e: "end", id, durationMs });
    };
  // What fails here must not fail the work it is about: said once, then off.
  const safely = (fn: () => void): void => {
    if (gone) return;
    try {
      fn();
    } catch (err) {
      gone = true;
      console.error("[wait-record] no longer reported to the parent:", err);
    }
  };
  const waits = createSlowWaits(
    sinkOf((id, words, atMs) => ({ e: "start", id, words, atMs })),
  );
  const stepSink = sinkOf((id, name, atMs) => ({ e: "step", id, name, atMs }));
  return {
    path,
    waits: (on) => (gone ? UNRECORDED : waits(on)),
    op: {
      count: ({ done, total }) =>
        safely(() => send({ e: "count", done, total })),
      slowSteps: (minMs) => {
        const spans = createSlowSpans(stepSink, {
          minMs,
          max: MAX_SLOW_STEPS,
          what: "step",
        });
        return (name) => {
          const span = spans(() => name);
          return {
            begin: () => safely(span.begin),
            end: () => safely(span.end),
          };
        };
      },
    },
  };
}
