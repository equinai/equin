import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import playwrightPackage from "playwright/package.json" with { type: "json" };
import {
  readEndpointResponse,
  sendEndpointRequest,
} from "@plugins/infra/plugins/endpoints/core";
import {
  envName,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { asNamespaceOrigin } from "@plugins/infra/plugins/namespace/core";
import {
  awakeTimeoutSignal,
  withDeadline,
} from "@plugins/packages/plugins/deadline/core";
import {
  LeaseGreetingSchema,
  startOutsideBrowser,
  type LeaseGreeting,
  type OutsideBrowserDisplay,
} from "./protocol";

/** The backend's answer: a ready install read, a cached bundle, one spawn. A first bundle takes longer. */
const START_MS = 120_000;
/**
 * From the spawn to the greeting: bun's start, then a Chromium launch the
 * lease process itself bounds at 120 s (`bin/lease.ts` LAUNCH_MS) and always
 * answers for. Above that bound, so this one only catches a lease process
 * that never came up.
 */
const GREETING_MS = 180_000;

/** A browser outside the sandbox, held for as long as this process holds it. */
export interface OutsideBrowserLease {
  /** The browser server's endpoint: `chromium.connect(endpoint)`. */
  readonly endpoint: string;
  /**
   * Give the browser back: the lease process closes it and exits. A process
   * that ends without calling this gives it back too — the kernel closes the
   * hold socket.
   */
  release(): Promise<void>;
}

function ownPlaywright(): string {
  const { version } = playwrightPackage as { version?: string };
  if (!version) throw new Error("playwright/package.json names no version");
  return version;
}

const minor = (v: string): string => v.split(".").slice(0, 2).join(".");

/**
 * The first line the lease process writes on the first connection to
 * `server`, once this side has said `token` there (the lease process launches
 * only for the socket that says it).
 */
function greetingOn(
  server: Server,
  token: string,
): Promise<{ greeting: LeaseGreeting; socket: Socket }> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("connection", (socket) => {
      socket.write(`${token}\n`);
      let text = "";
      socket.setEncoding("utf8");
      const onData = (chunk: string): void => {
        text += chunk;
        const end = text.indexOf("\n");
        if (end < 0) return;
        socket.off("data", onData);
        try {
          resolve({
            greeting: LeaseGreetingSchema.parse(JSON.parse(text.slice(0, end))),
            socket,
          });
        } catch (err) {
          reject(
            new Error(
              `the outside-browser lease process sent an unreadable greeting: ${text.slice(0, 200)}`,
              { cause: err },
            ),
          );
        }
      };
      socket.on("data", onData);
      socket.once("error", reject);
      socket.once("close", () =>
        reject(
          new Error(
            "the outside-browser lease process closed its connection before saying where its browser listens (its output log is in the data root's services/outside-browser/).",
          ),
        ),
      );
    });
  });
}

/**
 * A Chromium started OUTSIDE the Agent Bash sandbox for this process, which
 * is inside it and cannot start one (`launchChromium` refuses there).
 *
 * The backend that launched this agent (`PARENT_URL`) starts a detached lease
 * process running its own installed Chromium as a Playwright browser server on
 * loopback; this process connects to it with `chromium.connect(endpoint)`.
 * The lease is a Unix socket this process listens on, in its temp dir: the
 * lease process connects to it, and closes the browser when it closes — on
 * `release()`, or when this process ends however it ends.
 *
 * What the caller chooses is the display, nothing else: no executable, no
 * argument, no profile or downloads folder. Files a script asks the browser
 * for (a video, a trace, a download) are written by the server in its own
 * temp folder and streamed back, so they land where this process — inside
 * the sandbox — writes them.
 */
export async function leaseOutsideBrowser(opts: {
  display: OutsideBrowserDisplay;
}): Promise<OutsideBrowserLease> {
  const parent = readEnv("PARENT_URL");
  if (!parent) {
    throw new Error(
      `A browser from outside the sandbox is asked of the backend that launched this agent, and ${envName("PARENT_URL")} is not set: this is not an app-launched agent's process.`,
    );
  }
  const origin = asNamespaceOrigin(parent);
  // A short path: a Unix socket's is at most 104 bytes on macOS.
  const dir = await mkdtemp(join(tmpdir(), "ob-"));
  const holdSocket = join(dir, "hold.sock");
  const server = createServer();
  // Every connection accepted, so a failure after the lease process connected
  // still closes it: the close is what ends the lease (and `server.close`
  // waits for every connection to end).
  const accepted = new Set<Socket>();
  server.on("connection", (socket) => {
    accepted.add(socket);
    socket.once("close", () => accepted.delete(socket));
  });
  const cleanup = async (): Promise<void> => {
    for (const socket of accepted) socket.destroy();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(dir, { recursive: true, force: true });
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(holdSocket, () => {
        server.off("error", reject);
        resolve();
      });
    });
    // Settled into a result at once: it is read only after the start
    // answered, and a rejection in between must not go unhandled.
    const token = randomBytes(16).toString("hex");
    const greeted = greetingOn(server, token).then(
      (value) => ({ kind: "greeted" as const, ...value }),
      (error: unknown) => ({ kind: "failed" as const, error }),
    );
    const res = await sendEndpointRequest(
      (path, init) => fetch(`${origin}${path}`, init),
      startOutsideBrowser,
      {},
      {
        body: { display: opts.display, holdSocket, token },
        signal: awakeTimeoutSignal(START_MS),
      },
    );
    const started = await readEndpointResponse(
      startOutsideBrowser,
      res,
      (status, rawBody) =>
        `${origin} did not start a browser outside the sandbox: HTTP ${status}${rawBody ? ` ${rawBody.slice(0, 500)}` : ""}`,
    );
    const outcome = await withDeadline(
      greeted,
      GREETING_MS,
      () =>
        new Error(
          `outside-browser lease ${started.lease} did not report a browser within ${GREETING_MS / 1000} s (its output log is in the data root's services/outside-browser/).`,
        ),
    );
    if (outcome.kind === "failed") throw outcome.error;
    const { greeting, socket } = outcome;
    if (!greeting.ok) {
      socket.destroy();
      throw new Error(
        `The backend at ${origin} could not start a browser outside the sandbox: ${greeting.error}`,
      );
    }
    const ours = ownPlaywright();
    if (minor(ours) !== minor(greeting.playwright)) {
      socket.destroy();
      throw new Error(
        `This checkout runs playwright ${ours}; the backend at ${origin} serves its browser with playwright ${greeting.playwright} — they cannot connect. ` +
          "Inside the Agent Bash sandbox a script's browser is the launching backend's: run this from a session that is not sandboxed until both are on one version.",
      );
    }
    // Held, not awaited: neither keeps this process alive.
    socket.unref();
    server.unref();
    // The lease process ending first (killed, its own bound) closes the
    // socket: the browser is gone, and Playwright says so on the next call.
    socket.on("error", () => undefined);
    return {
      endpoint: greeting.endpoint,
      async release() {
        socket.destroy();
        await cleanup();
      },
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
