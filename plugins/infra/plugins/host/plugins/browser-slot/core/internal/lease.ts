import { connect, type Socket } from "node:net";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { AnswerSchema, firstLine, type Answer, type Ask } from "./protocol";

/** A share of a run's `e2e` slot. A process that ends gives it back too. */
export interface BrowserSlotLease {
  release(): void;
}

/**
 * The right to open a browser, for a script started by `./equin run`: resolves
 * once the run holds an `e2e` slot, which may take as long as the queue is. A
 * run that already holds one answers at once, so a script may open several
 * browsers, nested or not.
 *
 * It throws when no run started this process: a browser nobody admitted is
 * what this exists to make impossible. And when another process of the same
 * run has a browser open: each is a script of its own, for a run of its own.
 */
export async function leaseBrowserSlot(): Promise<BrowserSlotLease> {
  const path = readEnv("BROWSER_SLOT");
  if (path === undefined)
    throw new Error(
      "A script that opens a browser runs as `./equin run <script.ts> [args…]`, which takes the host slot its browser needs. This process was started some other way.",
    );
  const { answer, socket } = await ask(path, {
    want: "browser",
    pid: process.pid,
  });
  if (answer.kind === "held") return leaseOf(socket);
  socket.destroy();
  throw new Error(
    `No browser slot for this script: ${answer.kind === "refused" ? answer.why : "its run holds none"}.`,
  );
}

/**
 * The slot of the run that started this one, when that run holds one now:
 * waiting for a second slot while the starter holds the first and waits for
 * this run is how every slot could end up held by runs waiting for a slot.
 * `null`: nothing to share, take a slot as any run does.
 *
 * It throws when the starter already shares its slot with another run, since
 * runs started side by side would all drive browsers on one slot.
 */
export async function shareBrowserSlot(): Promise<BrowserSlotLease | null> {
  const path = readEnv("BROWSER_SLOT");
  if (path === undefined) return null;
  let asked: { answer: Answer; socket: Socket };
  try {
    asked = await ask(path, { want: "share", pid: process.pid });
  } catch (err) {
    // The run that started this one has ended: its slot went with it.
    if (err instanceof RunGoneError) return null;
    throw err;
  }
  const { answer, socket } = asked;
  if (answer.kind === "held") return leaseOf(socket);
  socket.destroy();
  if (answer.kind === "none-held") return null;
  throw new Error(answer.why);
}

/** The run behind the socket ended, before or while it was asked. */
class RunGoneError extends Error {
  constructor(cause?: unknown) {
    super("the `./equin run` that started this process has ended", { cause });
  }
}

function leaseOf(socket: Socket): BrowserSlotLease {
  // Held, not awaited: a lease never given back must not keep a finished
  // script alive.
  socket.unref();
  // The run ending first is a close like any other; nothing is read any more.
  socket.on("error", () => undefined);
  return { release: () => void socket.destroy() };
}

function ask(
  path: string,
  wanted: Ask,
): Promise<{ answer: Answer; socket: Socket }> {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    socket.setEncoding("utf8");
    let text = "";
    const settle = (fn: () => void): void => {
      socket.off("data", onData);
      socket.off("error", onGone);
      socket.off("close", onGone);
      fn();
    };
    const onGone = (err?: unknown): void =>
      settle(() => {
        // Left listening: a reset can still arrive behind this one.
        socket.on("error", () => undefined);
        socket.destroy();
        reject(new RunGoneError(err instanceof Error ? err : undefined));
      });
    const onData = (chunk: string): void => {
      text += chunk;
      const line = firstLine(text);
      if (line === null) return;
      settle(() => {
        try {
          resolve({ answer: AnswerSchema.parse(JSON.parse(line)), socket });
        } catch (err) {
          socket.destroy();
          reject(err);
        }
      });
    };
    socket.on("data", onData);
    socket.once("error", onGone);
    socket.once("close", onGone);
    socket.write(`${JSON.stringify(wanted)}\n`);
  });
}
