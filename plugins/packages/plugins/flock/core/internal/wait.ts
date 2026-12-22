import { askWait, type Wait } from "@plugins/packages/plugins/wait-record/core";
import { scriptPath } from "@plugins/infra/plugins/paths/plugins/repo-root/core";

/**
 * A lock this process holds — either on one of its own fds or through a
 * `flock-wait` child that holds it on our behalf. Either way the kernel drops it
 * when this process dies: an fd closes with the process, and the child sees its
 * stdin hit EOF and exits.
 */
export interface HeldFlock {
  /**
   * The SYNCHRONOUS half of `release()`: the instant this returns the lock is
   * free host-wide (the fd is closed, or the holding child has been signalled —
   * flock releases on process death, so what is left is only the reap).
   * Exists for callers that cannot await (an `AbortSignal` listener).
   * Idempotent.
   */
  releaseNow(): void;
  /** `releaseNow()`, then reap the holding child if there is one. Idempotent. */
  release(): Promise<void>;
}

export interface WaitForFlockOptions {
  /**
   * Stop waiting. An abort while the wait is pending kills the waiting child,
   * reaps it, and the call THROWS `signal.reason` (the standard `AbortSignal`
   * contract). A grant that lands in the same turn as the abort is handed back
   * and the call throws too — a cancelled caller never receives a lock it would
   * have to remember to release.
   *
   * Only the WAIT is cancellable: once the call has returned, the lock's lifetime
   * is the caller's (`release()`), and a later abort of the same signal does
   * nothing to it.
   */
  signal?: AbortSignal;
  /**
   * Wait for a SHARED lock instead of the exclusive one: granted as soon as no
   * process holds the file exclusively, alongside any other shared holders.
   */
  shared?: boolean;
  /**
   * The wait this one is part of, for a primitive built on this lock that
   * records its own (`askWait`): then nothing is recorded here, or one wait
   * would be in the record twice. `UNRECORDED` for a lock only WATCHED in the
   * background, where no work is held up. Omitted, the wait is recorded under
   * the lock file's name.
   */
  within?: Wait;
}

const FLOCK_WAIT_PATH = scriptPath(
  "plugins/packages/plugins/flock/scripts/flock-wait.ts",
);

/** The child's grant: its whole FIRST line (anything else first is a `failed: …`). */
const GRANTED_LINE = "granted";

/**
 * The Bun this process runs on, to exec the child on. Linux spells an
 * executable whose name was renamed over or removed `<path> (deleted)`, and
 * Bun's `process.execPath` (read from `/proc/self/exe` at startup) with it —
 * a re-cloned `equin · <verb>` does that to the processes it named, and
 * spawning that execPath is ENOENT. `/proc/self/exe` execs the running file
 * whatever became of its name; `argv0` keeps the child's argv (what `ps` shows
 * and `processKindOf` reads) as it was.
 */
const SELF_EXE =
  process.platform === "linux" ? "/proc/self/exe" : process.execPath;

// One `flock-wait` child that blocks (off our event loop, on a worker thread of
// its own) on ONE lock file and writes "granted\n" once it holds it. `--smol`
// halves RSS (37 MB vs 76 MB).
//
// Module-level on purpose: `WaitChild` is derived from *this* function's return
// type, so the literal `stdin: "pipe"` / `stdout: "pipe"` options narrow `stdin`
// to a `FileSink` and `stdout` to a `ReadableStream`. A bare
// `ReturnType<typeof Bun.spawn>` widens both to `number | ... | undefined`.
//
// `stdin` stays an open pipe for the child's whole life on purpose: it is the
// release channel. The child holds the lock until its stdin hits EOF — which
// happens when WE die, by any means, SIGKILL included — so a lock held through
// a child can never outlive the process it was taken for.
//
// `detached: true` (a session, so a process group, of its own) because the
// child is OURS alone: only this process ends it — its release (SIGTERM to the
// child's pid), an abort (SIGKILL), or its own death (stdin EOF). In our group,
// a signal aimed at US reached it too: the gateway stops a backend by
// SIGTERMing the backend's whole group, and a hot restart's drain did so while
// a spawn on the old backend was still waiting on an uncontended lock — the
// child exited, and the wait failed as "exited before granting" though nothing
// about the lock was wrong (report-1796148793-wvau3r, report-1796060488-qetk80,
// each within 0.2 s of the new main backend's ready). Our own end is still
// reached: when we exit, by any means, its stdin hits EOF.
//
// A child that cannot grant says why on stdout (`failed: …`, see the script)
// before it exits, so the reason reaches us on the pipe already read; stderr
// stays inherited (a second pipe would hold a read pending across every
// release — Bun's exit-during-pull wedge, `infra/spawn`).
function spawnWait(file: string, shared: boolean) {
  return Bun.spawn([SELF_EXE, "--smol", FLOCK_WAIT_PATH], {
    argv0: process.execPath,
    detached: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
    env: {
      ...process.env,
      FLOCK_WAIT_FILE: file,
      FLOCK_WAIT_MODE: shared ? "shared" : "exclusive",
    },
  });
}

type WaitChild = ReturnType<typeof spawnWait>;

/**
 * Wait — push-based, without blocking the event loop — until the exclusive
 * `flock` on `path` can be taken (or the shared one, with `opts.shared`), and
 * return it held.
 *
 * `flockTry` is the only acquire that may run on an event loop (a synchronous
 * FFI `flock(LOCK_EX)` freezes the thread it runs on), so the blocking call runs
 * in a `flock-wait` child (`scripts/flock-wait.ts`), on a worker thread of that
 * child so its main thread stays free to notice its parent dying. The child
 * relays `granted` and then HOLDS the lock until released. No polling: the wait
 * is woken by the kernel granting the lock, including when the previous holder
 * dies by SIGKILL.
 *
 * The lock file (and its directory) are created if missing. A child that exits
 * without granting is a loud throw — never a silently-skipped lock.
 *
 * Cost: one `bun --smol` process (~37 MB) per pending wait. Cheap next to the
 * work a caller waits for (a check run, a build); not something to fan out by
 * the thousand.
 */
export async function waitForFlock(
  path: string,
  opts: WaitForFlockOptions = {},
): Promise<HeldFlock> {
  const { signal, within } = opts;
  if (within === undefined) {
    const wait = askWait({ kind: "lock", name: lockName(path) });
    wait.blocked();
    try {
      const held = await waitForFlock(path, { ...opts, within: wait });
      wait.end("acquired");
      return held;
    } catch (err) {
      wait.end("aborted");
      throw err;
    }
  }
  // First line: a caller that has already been told to stop never spawns.
  signal?.throwIfAborted();
  const child = spawnWait(path, opts.shared === true);

  // Cancellation is expressed as KILLING OUR OWN CHILD, never as a
  // `Promise.race` against the signal. Racing would abandon a pending
  // `reader.read()` whose later rejection has no owner — a floating rejection on
  // exactly the path being made safe. A dead child closes its stdout instead, so
  // the read completes normally (as EOF) and unwinds through the code below.
  const onAbort = (): void => {
    child.kill(9);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const outcome = await awaitGranted(child.stdout);
    if (outcome.kind === "closed") {
      // The child closed its stdout without granting: it is exiting. Its exit
      // status and what it said are the reason — read both before reporting.
      await child.exited;
      signal?.throwIfAborted(); // our own kill caused this EOF — report the abort
      throw new FlockWaitExitedError(path, {
        exitCode: child.exitCode,
        signalCode: child.signalCode,
        said: outcome.said,
      });
    }
  } catch (err) {
    // Reap before reporting: an unreaped child is a zombie, and a live one
    // could still be parked on the lock.
    child.kill(9);
    await child.exited;
    signal?.throwIfAborted(); // our own kill caused this EOF — report the abort
    throw err;
  } finally {
    // Removed unconditionally: once the call returns, the lock's lifetime is
    // the caller's, and a later abort must not kill a child that now HOLDS it.
    signal?.removeEventListener("abort", onAbort);
  }
  const held = childHold(child);
  if (signal?.aborted) {
    // Granted in the same turn as the abort: do not hand a lock to a caller
    // that has stopped running.
    await held.release();
    signal.throwIfAborted();
  }
  return held;
}

/** `locks/push/size.lock` → `push/size`: what a wait on the file is called. */
function lockName(path: string): string {
  return path
    .split("/")
    .slice(-2)
    .join("/")
    .replace(/\.lock$/, "");
}

/**
 * A `flock-wait` child ended without granting the lock — never a lock the
 * caller may assume it holds. Carries how the child ended and the reason it
 * gave (`said`, its stdout: `failed: …`, empty when it died unable to say).
 */
export class FlockWaitExitedError extends Error {
  readonly path: string;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly said: string;
  constructor(
    path: string,
    ended: {
      exitCode: number | null;
      signalCode: NodeJS.Signals | number | null;
      said: string;
    },
  ) {
    const how =
      ended.signalCode !== null
        ? `killed by ${String(ended.signalCode)}`
        : `exit code ${String(ended.exitCode)}`;
    const said = ended.said.trim();
    super(
      `waitForFlock(${path}): flock-wait child exited before granting the lock (${how})` +
        (said === "" ? "" : `: ${said}`),
    );
    this.name = "FlockWaitExitedError";
    this.path = path;
    this.exitCode = ended.exitCode;
    this.signalCode = ended.signalCode;
    this.said = said;
  }
}

/** The `HeldFlock` for a lock a granted `flock-wait` child holds. */
function childHold(child: WaitChild): HeldFlock {
  let released = false;
  const releaseNow = (): void => {
    if (released) return;
    released = true;
    // SIGTERM: the child's handler exits, closing its fd, which releases the
    // lock. (Its stdin EOF would do the same; the signal does not depend on the
    // pipe still being writable.)
    child.kill();
  };
  return {
    releaseNow,
    release: async () => {
      releaseNow();
      // Awaiting a settled `exited` is a no-op, so a second call stays idempotent.
      await child.exited;
    },
  };
}

/**
 * Read `stream` until its first line is `granted` (the child holds
 * its lock), or until it closes without it (the child is exiting without the
 * lock) — with what it wrote, its reason. Async — the event loop is never
 * blocked.
 */
async function awaitGranted(
  stream: ReadableStream<Uint8Array>,
): Promise<{ kind: "granted" } | { kind: "closed"; said: string }> {
  const decoder = new TextDecoder();
  let buffer = "";
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      const newline = buffer.indexOf("\n");
      if (newline !== -1 && buffer.slice(0, newline) === GRANTED_LINE)
        return { kind: "granted" };
      if (done) return { kind: "closed", said: buffer + decoder.decode() };
    }
  } finally {
    reader.releaseLock();
  }
}
