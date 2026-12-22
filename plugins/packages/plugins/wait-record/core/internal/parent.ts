import { connect, type Socket } from "node:net";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import type { ChildWaitLine } from "./protocol";
import { createSlowWaits } from "./slow-waits";
import { UNRECORDED, type WaitRecorder } from "./wait";

let reporting: { path: string; record: WaitRecorder } | null = null;

/**
 * The recorder that reports to the operation this process runs inside
 * (`serveChildWaits`, named by the env), or `null` when there is none. It
 * connects at the first wait worth recording, so a process that never waits a
 * second opens nothing.
 */
export function parentWaits(): WaitRecorder | null {
  const path = readEnv("OP_WAITS");
  if (path === undefined) return null;
  if (reporting?.path !== path) reporting = { path, record: reportTo(path) };
  return reporting.record;
}

function reportTo(path: string): WaitRecorder {
  let socket: Socket | null = null;
  let gone = false;
  let lastId = 0;
  const send = (line: ChildWaitLine): void => {
    if (gone) return;
    if (socket === null) {
      socket = connect(path);
      // Reporting must not keep a finished process alive.
      socket.unref();
      // Expected, and not a fault of this process: the operation ended first
      // and took its socket along. Its waits then belong to nobody.
      socket.on("error", () => {
        gone = true;
      });
    }
    socket.write(`${JSON.stringify(line)}\n`);
  };
  const report = createSlowWaits((words, atMs) => {
    const id = ++lastId;
    send({ e: "start", id, words, atMs });
    return (durationMs) => send({ e: "end", id, durationMs });
  });
  return (on) => (gone ? UNRECORDED : report(on));
}
