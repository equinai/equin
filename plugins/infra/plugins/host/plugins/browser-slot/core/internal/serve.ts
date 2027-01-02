import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envEntries } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { createCancellation } from "@plugins/packages/plugins/cancellation/core";
import { promiseWithResolvers } from "@plugins/packages/plugins/floor-compat/core";
import { AskSchema, firstLine, type Answer, type Ask } from "./protocol";

/** The longest path a unix socket may have on macOS (Linux allows 107). */
const MAX_SOCKET_PATH = 103;

/**
 * Where a run's slot comes from. `held`: the run was admitted before its
 * script started and stays so until it ends. `on-demand`: `hold` takes a slot,
 * calls `whileHeld` once it has it and gives it back when that settles;
 * `signal` cancels the wait, and `hold` then throws the signal's reason.
 */
export type RunSlot =
  | { kind: "held" }
  | {
      kind: "on-demand";
      hold(whileHeld: () => Promise<void>, signal: AbortSignal): Promise<void>;
    };

export interface ServedBrowserSlot {
  /** What the script is started with, to find this run. */
  env: Record<string, string>;
  /** Stop answering and give the slot back; resolves once it is given back. */
  close(): Promise<void>;
}

/** How a wait for a slot ended. */
type Wait = { kind: "granted" } | { kind: "failed"; error: unknown };

/** A slot being waited for or held, until `end`. */
interface Holding {
  /** Never rejects: a failure is each asker's refusal. */
  waited: Promise<Wait>;
  isGranted(): boolean;
  end(): void;
  /** Settles, never rejects, once the slot is given back. */
  over: Promise<void>;
}

function startHolding(slot: Extract<RunSlot, { kind: "on-demand" }>): Holding {
  const cancellation = createCancellation("the wait for a browser slot");
  const waited = promiseWithResolvers<Wait>();
  const ended = promiseWithResolvers<void>();
  let isGranted = false;
  const over = slot
    .hold(async () => {
      isGranted = true;
      waited.resolve({ kind: "granted" });
      await ended.promise;
    }, cancellation.signal)
    .catch((err: unknown) => {
      // Said here when nobody can be refused any more: giving back failed.
      if (isGranted) console.error("[browser-slot] giving the slot back:", err);
      waited.resolve({ kind: "failed", error: err });
    });
  return {
    waited: waited.promise,
    isGranted: () => isGranted,
    end: () => {
      ended.resolve();
      if (!isGranted) cancellation.cancel();
    },
    over,
  };
}

/**
 * Serve a run's slot to the processes it starts, for the run's life. An
 * `on-demand` slot is taken when the first browser is asked for and given back
 * when the last one closes, so a script that opens none never waits.
 */
export async function serveBrowserSlot(
  slot: RunSlot,
): Promise<ServedBrowserSlot> {
  const path = join(tmpdir(), `equin-slot-${randomUUID().slice(0, 13)}.sock`);
  if (path.length > MAX_SOCKET_PATH)
    throw new Error(
      `the temp folder's path is too long for a socket (${path}): a script could not ask for its browser slot`,
    );
  const sockets = new Set<Socket>();
  const leases = new Set<Socket>();
  let sharedWith: Socket | null = null;
  /** The one process with browsers open on this slot, and its leases. */
  let driver: { pid: number; leases: Set<Socket> } | null = null;
  let holding: Holding | null = null;
  let last: Promise<void> = Promise.resolve();

  const giveBack = (socket: Socket): void => {
    sockets.delete(socket);
    if (sharedWith === socket) sharedWith = null;
    if (driver?.leases.delete(socket) && driver.leases.size === 0)
      driver = null;
    if (!leases.delete(socket) || leases.size > 0) return;
    holding?.end();
    holding = null;
  };

  const answerBrowser = async (
    socket: Socket,
    pid: number,
  ): Promise<Answer> => {
    if (driver !== null && driver.pid !== pid)
      return {
        kind: "refused",
        why: "another process started by the same `./equin run` has a browser open or is waiting for one, and one slot is one script's. Start each script with its own `./equin run`, which queues for its own slot",
      };
    driver ??= { pid, leases: new Set() };
    driver.leases.add(socket);
    leases.add(socket);
    if (slot.kind === "held") return { kind: "held" };
    if (holding === null) {
      holding = startHolding(slot);
      last = Promise.all([last, holding.over]).then(() => undefined);
    }
    const mine = holding;
    const wait = await mine.waited;
    if (wait.kind === "granted") return { kind: "held" };
    // The next asker tries again rather than hear this failure.
    if (holding === mine) holding = null;
    return {
      kind: "refused",
      why:
        wait.error instanceof Error ? wait.error.message : String(wait.error),
    };
  };

  const answerShare = (socket: Socket): Answer => {
    if (slot.kind !== "held" && !holding?.isGranted())
      return { kind: "none-held" };
    if (sharedWith !== null)
      return {
        kind: "refused",
        why: "The script that started this one holds one browser slot and already shares it with another script it started. Run them one after the other, or start them before (or without) opening a browser of its own.",
      };
    sharedWith = socket;
    // The slot is kept for it, even once the sharer closed its own browser.
    leases.add(socket);
    return { kind: "held" };
  };

  const answer = async (socket: Socket, ask: Ask): Promise<void> => {
    const reply =
      ask.want === "browser"
        ? await answerBrowser(socket, ask.pid)
        : answerShare(socket);
    if (!socket.destroyed) socket.write(`${JSON.stringify(reply)}\n`);
  };

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    let text = "";
    const onData = (chunk: string): void => {
      text += chunk;
      const line = firstLine(text);
      if (line === null) return;
      socket.off("data", onData);
      // Nothing more is read; its close still has to arrive.
      socket.resume();
      answer(socket, AskSchema.parse(JSON.parse(line))).catch(
        (err: unknown) => {
          console.error("[browser-slot] a script could not be answered:", err);
          socket.destroy();
        },
      );
    };
    socket.on("data", onData);
    // A reset is a close: the `close` event follows.
    socket.on("error", () => undefined);
    socket.once("close", () => giveBack(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return {
    env: envEntries({ BROWSER_SLOT: path }),
    close: async () => {
      server.close();
      for (const socket of [...sockets]) {
        socket.destroy();
        giveBack(socket);
      }
      await last;
    },
  };
}
