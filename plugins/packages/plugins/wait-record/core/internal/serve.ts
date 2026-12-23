import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readEnv,
  setEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { parseChildLine, type ChildCount } from "./protocol";

/** The longest path a unix socket may have on macOS (Linux allows 107). */
const MAX_SOCKET_PATH = 103;

/** More than this without a newline is no report of ours. */
const MAX_PENDING_CHARS = 64 * 1024;

export interface ChildReports {
  /** Stop listening and remove the socket: later descendants record nothing. */
  close(): void;
}

/** Ends a wait or a step; without a length when the child went away first. */
type EndOf = (durationMs?: number) => void;

export interface ChildReportHandlers {
  onWait(words: string, atMs: number): EndOf;
  onStep(name: string, atMs: number): EndOf;
  /** `null`: the child that counted is gone, and its count with it. */
  onCount(count: ChildCount | null): void;
}

/**
 * Hear what the processes this one starts report (`askWait`, `parentOp`), from
 * now on. The function a wait's or a step's handler returns is called when it
 * ends: with its awake length, or without one when the child went away first
 * (killed, or crashed).
 *
 * The socket's path is put in this process's env, which its children inherit.
 * A socket that cannot be opened is said once: the work goes on, its children's
 * waits unrecorded.
 */
export function serveChildReports(on: ChildReportHandlers): ChildReports {
  const path = join(tmpdir(), `equin-waits-${randomUUID().slice(0, 13)}.sock`);
  const off = (why: unknown): void => {
    if (readEnv("OP_WAITS") === path) unsetEnv("OP_WAITS");
    console.error(
      "[wait-record] child processes' waits and steps not recorded:",
      why,
    );
  };
  if (path.length > MAX_SOCKET_PATH) {
    off(`the temp folder's path is too long for a socket (${path})`);
    return { close: () => {} };
  }
  const children = new Set<Socket>();
  /** The child whose count shows: the last to give one. */
  let counting: Socket | null = null;
  const server = createServer((child) => {
    children.add(child);
    child.unref();
    child.setEncoding("utf8");
    const open = new Map<number, EndOf>();
    let pending = "";
    const hear = (text: string): void => {
      const line = parseChildLine(text);
      if (line === null) return;
      switch (line.e) {
        case "count":
          counting = child;
          on.onCount({ done: line.done, total: line.total });
          return;
        case "start":
          if (!open.has(line.id))
            open.set(line.id, on.onWait(line.words, line.atMs));
          return;
        case "step":
          if (!open.has(line.id))
            open.set(line.id, on.onStep(line.name, line.atMs));
          return;
        case "end":
          open.get(line.id)?.(line.durationMs);
          open.delete(line.id);
      }
    };
    child.on("data", (chunk: string) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      try {
        for (const line of lines) hear(line);
      } catch (err) {
        console.error("[wait-record] a child's reports are not recorded:", err);
        child.destroy();
      }
      if (pending.length > MAX_PENDING_CHARS) child.destroy();
    });
    child.on("error", (err) =>
      console.error("[wait-record] a child's connection broke:", err),
    );
    child.on("close", () => {
      children.delete(child);
      for (const end of open.values()) end();
      open.clear();
      if (counting !== child) return;
      counting = null;
      on.onCount(null);
    });
  });
  server.on("error", off);
  setEnv("OP_WAITS", path);
  server.listen(path);
  // Listening must not keep a finished operation alive.
  server.unref();
  return {
    close: () => {
      if (readEnv("OP_WAITS") === path) unsetEnv("OP_WAITS");
      // Removes the socket's file too, before it returns.
      server.close();
      for (const child of children) child.destroy();
    },
  };
}
