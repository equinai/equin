/**
 * One outside-browser lease: a Chromium for ONE script that runs inside the
 * Agent Bash sandbox, where Chromium cannot start. A backend launches this
 * process detached (`machine/internal/start.ts`), outside the sandbox; it
 * serves the installed Chromium as a Playwright browser server on loopback
 * and tells the script where, over the Unix socket the script listens on (the
 * hold socket), once that socket has said the request's token. The browser lives as long as that connection: when it closes
 * — the script released it, ended, or was killed — the browser is closed and
 * this process exits.
 *
 * The script chooses the display and nothing else. Run as a self-contained
 * bundle (`infra/spawn/daemon/bundle`), never from a checkout: it outlives
 * its backend, and main's checkouts are slots a later build rewrites.
 */
import { rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import type { BrowserServer } from "playwright";
import playwrightPackage from "playwright/package.json" with { type: "json" };
import { readyNow } from "@plugins/infra/plugins/deps/deps";
import { launchChromiumServer } from "@plugins/infra/plugins/deps/plugins/playwright-browser/deps";
import { publishWorksFor } from "@plugins/infra/plugins/host/plugins/host-admission/server";
import { chromium } from "@plugins/infra/plugins/safe-fetch/plugins/browser-fetch/deps";
import {
  OutsideBrowserDisplaySchema,
  type LeaseGreeting,
  type OutsideBrowserDisplay,
} from "../core/internal/protocol";
import { peerPid } from "./internal/peer-pid";

/** A Chromium launch on a loaded host (the layout suite's own launch allows as much). */
const LAUNCH_MS = 120_000;
/** The script's socket says its token as soon as it accepts the connection. */
const TOKEN_MS = 15_000;
/**
 * No lease outlives this: a script that hangs forever with its socket open
 * (nothing here can see why) does not hold a Chromium for days. Far above the
 * longest run — a soak is minutes, the layout suite under a loaded host less.
 */
const LEASE_MAX_MS = 2 * 60 * 60_000;

function argValue(name: string): string {
  const i = process.argv.indexOf(name);
  const value = i >= 0 ? process.argv[i + 1] : undefined;
  if (!value)
    throw new Error(`[outside-browser] lease: ${name} <value> is required`);
  return value;
}

const holdSocket = argValue("--hold");
const pidFile = argValue("--pid-file");
const logFile = argValue("--log-file");
const token = argValue("--token");
const display = OutsideBrowserDisplaySchema.parse(argValue("--display"));

writeFileSync(pidFile, `${process.pid}\n`);

/**
 * The launch for a display — the e2e harness's `displayLaunchOptions` for its
 * two windowless displays, decided here so a caller hands over a name, never
 * an argument list.
 */
function launchFor(d: OutsideBrowserDisplay): {
  headless: boolean;
  args: string[];
} {
  switch (d) {
    case "headless-shell":
      return { headless: true, args: [] };
    case "chrome":
      // Playwright passes no --headless for `headless: false`; this one makes
      // the headed binary run windowless.
      return { headless: false, args: ["--headless=new"] };
  }
}

function playwrightVersion(): string {
  // `playwright` is an external beside the bundle, and this resolves there
  // exactly as `import("playwright")` does.
  const { version } = playwrightPackage as { version?: string };
  if (!version) throw new Error("playwright/package.json names no version");
  return version;
}

let server: BrowserServer | null = null;
let ending = false;

/** Close the browser and leave. A failed lease keeps its log for whoever looks. */
async function end(code: number, why: string): Promise<never> {
  if (ending) return new Promise<never>(() => undefined);
  ending = true;
  if (code !== 0) console.error(`[outside-browser] lease ending: ${why}`);
  try {
    await server?.close();
  } finally {
    try {
      rmSync(pidFile, { force: true });
      if (code === 0) rmSync(logFile, { force: true });
    } finally {
      process.exit(code);
    }
  }
}

function greet(socket: Socket, greeting: LeaseGreeting): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.write(`${JSON.stringify(greeting)}\n`, (err) =>
      err ? reject(err) : resolve(),
    );
  });
}

/**
 * The first line the socket says, which must be the caller's token: the
 * socket path came in a request, and only the caller's own socket says the
 * token that came with it. Anything else — another socket, silence — and this
 * process leaves having written nothing there.
 */
function tokenSaid(socket: Socket): Promise<boolean> {
  return new Promise((resolve) => {
    let text = "";
    const settle = (ok: boolean): void => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("close", onClose);
      resolve(ok);
    };
    const onData = (chunk: Buffer): void => {
      text += chunk.toString("utf8");
      const end = text.indexOf("\n");
      if (end >= 0) settle(text.slice(0, end) === token);
      else if (text.length > 256) settle(false);
    };
    const onClose = (): void => settle(false);
    const timer = setTimeout(() => settle(false), TOKEN_MS);
    socket.on("data", onData);
    socket.once("close", onClose);
  });
}

async function serve(socket: Socket): Promise<void> {
  if (!(await tokenSaid(socket)))
    return end(1, `the socket at ${holdSocket} did not say this lease's token`);
  if (socket.destroyed) return end(0, "released before the launch");
  // Whose browser this is, asked while the script is known to be there.
  const script = peerPid(socket);
  // Nothing more is read from it; its close still arrives.
  socket.resume();
  let released = false;
  const onRelease = (): void => {
    released = true;
    // Mid-launch, the launch finishes first (below) and then ends.
    if (server !== null) void end(0, "released");
  };
  socket.once("close", onRelease);

  const installed = await readyNow(chromium);
  if (installed.kind !== "ready") {
    await greet(socket, {
      ok: false,
      error: `Chromium is not installed (${installed.kind}). Run \`./equin deps install chromium\`.`,
    });
    return end(1, `chromium ${installed.kind}`);
  }
  // Before the launch: this process is its backend's child, and the browser is
  // the script's — for what the script's run is measured to use, and for who
  // the machine's memory and CPU are charged to. Held until this process is
  // gone (the kernel drops the lock).
  await publishWorksFor(script);
  let launched: BrowserServer;
  try {
    launched = await launchChromiumServer(installed.ready, {
      // This process's own handlers below close the browser, then exit.
      signals: "process",
      timeout: LAUNCH_MS,
      ...launchFor(display),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!released)
      await greet(socket, {
        ok: false,
        error: `Chromium did not launch: ${message}`,
      });
    return end(1, `launch failed: ${message}`);
  }
  server = launched;
  if (released) return end(0, "released during the launch");
  // The browser dying under the script (a crash, a kill) ends the lease: the
  // script's connection drops with it.
  launched.on("close", () => void end(1, "the browser closed on its own"));
  await greet(socket, {
    ok: true,
    endpoint: launched.wsEndpoint(),
    playwright: playwrightVersion(),
  });
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => void end(0, signal));
}
setTimeout(
  () => void end(1, `held longer than ${LEASE_MAX_MS / 60_000} min`),
  LEASE_MAX_MS,
);

const socket = connect(holdSocket);
// Nobody listens: the script that asked is already gone.
const onConnectError = (err: Error): void =>
  void end(1, `could not reach the hold socket ${holdSocket}: ${err.message}`);
socket.once("error", onConnectError);
socket.once("connect", () => {
  socket.off("error", onConnectError);
  // A reset is a close: the `close` event follows.
  socket.on("error", () => undefined);
  serve(socket).catch((err: unknown) => {
    console.error(err);
    void end(1, "the lease failed");
  });
});
