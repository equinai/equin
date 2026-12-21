/**
 * The checkout's change source for `./dir-listing.ts`: git's fsmonitor daemon,
 * asked directly over its socket "what changed since this token?".
 *
 * Every checkout someone uses runs one (`infra/git/fsmonitor` starts and keeps
 * it, a pinned git ≥ 2.55 on macOS), watching the checkout through FSEvents.
 * Its answer is the token for "now" and every path that changed since the
 * token asked about — or `/` ("anything may have changed") when it did not
 * issue that token (a daemon restarted, a resync after dropped events). That
 * is exactly the question the deps walk asks, so the walk costs what changed
 * rather than what exists. Measured on 2026-12-21: ~12 ms wall for an answer,
 * against 0.5–1 s wall (~0.13 s CPU) to stat the 11.4k directories under
 * `plugins/`.
 *
 * The protocol is git's simple-ipc over a unix socket at
 * `<git dir>/fsmonitor--daemon.ipc`: the request is the token in pkt-lines and
 * a flush, the answer pkt-lines up to a flush whose payload is
 * `<token>\0` then `<path>\0` per changed path (a directory with a trailing
 * `/`), paths relative to the checkout root.
 *
 * No daemon is no error: the answer is `unknown` and the walk stats every
 * directory as it did before. Nothing here starts one (a git with
 * `core.fsmonitor` on would, in the caller's tier; `infra/git/fsmonitor` owns
 * that).
 *
 * PRE-INSTALL-SAFE, like `ensure-deps.ts`: node builtins, relative modules and
 * `@plugins/*` aliases only.
 */
import { withDeadline } from "@plugins/packages/plugins/deadline/core";
import {
  readFileSync,
  statSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { isAbsolute, join, resolve } from "node:path";
import type { ChangeSource, TreeChanges } from "./dir-listing";

/**
 * How long an answer may take, in awake time, before the walk goes on without
 * it. A bound on a peer this process does not control, not a fix: the daemon
 * waits for FSEvents to deliver a cookie before it answers, and a pinned git
 * gives up on that after 1 s (answering `/`), so this leaves it room to say so
 * itself; a system git's daemon has no such bound (`infra/git/fsmonitor`'s
 * CLAUDE.md: reads held 9–109 s while fseventsd lagged).
 */
const ANSWER_BUDGET_MS = 1_500;

/** The token sent when the record holds none: no daemon issued it, so the answer is `/` plus the current token. */
const NO_TOKEN = "builtin:none";

const FLUSH = "0000";

/** The longest unix socket path `connect(2)` takes on macOS (`sun_path`, 104 bytes with its NUL). */
const MAX_SOCKET_PATH = 103;

/** The checkout's git dir: `.git` itself, or the one a linked worktree's `.git` file names. */
function gitDirOf(root: string): string | null {
  const dotGit = join(root, ".git");
  const st = statSync(dotGit, { throwIfNoEntry: false });
  if (st === undefined) return null;
  if (st.isDirectory()) return dotGit;
  const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
  if (!match) return null;
  const target = match[1]!.trim();
  return isAbsolute(target) ? target : resolve(root, target);
}

/** One pkt-line: four hex digits of length (itself included), then the payload. */
function pktLine(payload: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from((payload.length + 4).toString(16).padStart(4, "0")),
    payload,
  ]);
}

/**
 * The payload of a pkt-line stream up to its first flush, or `null` while the
 * flush has not arrived yet.
 */
export function readPktLines(stream: Buffer): Buffer | null {
  const parts: Buffer[] = [];
  let at = 0;
  while (at + 4 <= stream.length) {
    const len = Number.parseInt(stream.subarray(at, at + 4).toString(), 16);
    if (Number.isNaN(len) || (len > 0 && len < 4)) {
      throw new FsmonitorProtocolError(
        `bad pkt-line length ${JSON.stringify(stream.subarray(at, at + 4).toString())}`,
      );
    }
    if (len === 0) return Buffer.concat(parts);
    if (at + len > stream.length) return null;
    parts.push(stream.subarray(at + 4, at + len));
    at += len;
  }
  return null;
}

class FsmonitorProtocolError extends Error {
  override name = "FsmonitorProtocolError";
}

/** Reads the daemon's answer payload: `<token>\0<path>\0…`, `/` alone meaning anything. */
export function parseAnswer(payload: Buffer): TreeChanges {
  const fields = payload.toString("utf8").split("\0");
  // Every field is NUL-terminated, so the split ends with an empty string.
  if (fields.length < 2 || fields.pop() !== "") {
    throw new FsmonitorProtocolError(
      `answer is not NUL-terminated fields (${payload.length} bytes)`,
    );
  }
  const token = fields[0]!;
  if (!token.startsWith("builtin:")) {
    throw new FsmonitorProtocolError(`answer token ${JSON.stringify(token)}`);
  }
  const paths = fields.slice(1);
  if (paths.includes("/")) return { kind: "unknown", token };
  return { kind: "since", token, paths };
}

class AnswerTimeout extends Error {
  override name = "AnswerTimeout";
}

/** Sends `token` to the daemon at `socketPath` and returns its answer's payload. */
function ask(
  socketPath: string,
  token: string,
): { answer: Promise<Buffer>; close: () => void } {
  let abandoned = false;
  let close = (): void => {
    abandoned = true;
  };
  const answer = new Promise<Buffer>((resolveAnswer, reject) => {
    let received = Buffer.alloc(0);
    let settled = false;
    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };
    Bun.connect({
      unix: socketPath,
      socket: {
        open(socket) {
          // Given up on before the connection opened: end it now rather than
          // keep this process alive for an answer nobody reads.
          if (abandoned) {
            socket.end();
            return;
          }
          close = () => socket.end();
          socket.write(
            Buffer.concat([pktLine(Buffer.from(token)), Buffer.from(FLUSH)]),
          );
        },
        data(socket, chunk) {
          received = Buffer.concat([received, chunk]);
          let payload: Buffer | null;
          try {
            payload = readPktLines(received);
          } catch (err) {
            // Settled before the end: `end()` runs the close handler at once.
            settle(() => reject(err));
            socket.end();
            return;
          }
          if (payload === null) return;
          settle(() => resolveAnswer(payload));
          socket.end();
        },
        close() {
          settle(() =>
            reject(
              new FsmonitorProtocolError(
                `the daemon closed the connection before its answer's flush (${received.length} bytes)`,
              ),
            ),
          );
        },
        error(_socket, err) {
          settle(() => reject(err));
        },
      },
    }).catch((err: unknown) => settle(() => reject(err)));
  });
  return { answer, close: () => close() };
}

/** Connection failures that mean "no daemon answers here (for us)". */
const NO_DAEMON_CODES = new Set([
  "ENOENT",
  "ECONNREFUSED",
  "ENOTSOCK",
  // The daemon went away mid-request (restarted by infra/git/fsmonitor).
  "ECONNRESET",
  "EPIPE",
  // The Agent Bash sandbox refuses unix-socket connects.
  "EPERM",
  "EACCES",
  // Bun's names for the same failures.
  "FailedToOpenSocket",
  "ConnectionRefused",
]);

/**
 * The change source for the checkout at `root`: the answer of its fsmonitor
 * daemon, or `unknown` when it has none, did not answer in time, or answered
 * something this module cannot read — never a smaller answer than the truth.
 * `log` receives one line for a protocol surprise (a git whose answer changed
 * shape), so the fallback to a full walk is never silent about why.
 */
export function fsmonitorChangeSource(
  root: string,
  log: (line: string) => void,
): ChangeSource {
  return async (since) => {
    const gitDir = gitDirOf(root);
    if (gitDir === null) return { kind: "unknown", token: null };
    const socketPath = join(gitDir, "fsmonitor--daemon.ipc");
    if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH) {
      return { kind: "unknown", token: null };
    }
    const socketStat = statSync(socketPath, { throwIfNoEntry: false });
    if (socketStat === undefined || !socketStat.isSocket()) {
      return { kind: "unknown", token: null };
    }
    const request = ask(socketPath, since ?? NO_TOKEN);
    try {
      const payload = await withDeadline(
        request.answer,
        ANSWER_BUDGET_MS,
        () => new AnswerTimeout(),
      );
      return parseAnswer(payload);
    } catch (err) {
      request.close();
      if (err instanceof AnswerTimeout) return { kind: "unknown", token: null };
      const code = (err as { code?: unknown }).code;
      if (typeof code === "string" && NO_DAEMON_CODES.has(code)) {
        return { kind: "unknown", token: null };
      }
      if (err instanceof FsmonitorProtocolError) {
        log(
          `deps: git's fsmonitor daemon answered in a shape this CLI cannot read (${err.message}); stat'ing every directory instead.`,
        );
        return { kind: "unknown", token: null };
      }
      throw err;
    }
  };
}
