import type { BrowserContext, Request } from "playwright";
import { UNREVERTED_WRITE_HEADER } from "@plugins/infra/plugins/request-origin/core";

/**
 * The writes a session still has on the wire, so closing it reverts only once
 * they have landed.
 *
 * Closing a context aborts its requests on the CLIENT side only: a POST that
 * was already sent still reaches the server and is applied, and a revert run
 * before it lands undoes everything but that write, which then sticks in the
 * user's data. The harness covers the same race by polling the ledger until
 * it stops changing; the host knows exactly which requests are outstanding,
 * so it waits for those instead.
 *
 * A request counts from the context's own `request` event: tracking starts
 * when the session opens, because the in-flight write this exists for was
 * sent before anyone asked to close. Context-level events also cover pages an
 * attached script opened through `bind()`.
 *
 * A request stamped `UNREVERTED_WRITE_HEADER` is not waited for:
 * `fetchEndpoint` stamps every write to an endpoint that does not declare
 * `agentReverted` — app-usage flushes, task edits, telemetry, the revert itself
 * — which records nothing the revert undoes, so its landing late changes
 * nothing. Waiting on those is what raised the `drain-writes … still
 * unanswered` false alarm. The claim cannot hide a revertible write: a ledger
 * refuses (throws) to record an agent write whose request carried the stamp.
 * An unstamped write (a raw `fetch`, a declaring endpoint) is waited for.
 */

/** Methods that cannot write. Everything else may. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Whether a request may write something the session's revert must wait for:
 * any non-safe method, unless it is stamped as recording nothing a revert
 * undoes.
 * `headers` as Playwright gives them (lower-cased names).
 */
export function isDrainedWrite(
  method: string,
  headers: Record<string, string>,
): boolean {
  if (SAFE_METHODS.has(method)) return false;
  return headers[UNREVERTED_WRITE_HEADER] === undefined;
}

export type DrainOutcome =
  { kind: "drained" } | { kind: "timeout"; pending: string[] };

export interface WriteDrain {
  /**
   * Stop the context sending anything new, then wait for every tracked write
   * already sent to get its response — at most `timeoutMs`. A response means
   * the server's handler ran, so its ledger entry is recorded.
   */
  drain(timeoutMs: number): Promise<DrainOutcome>;
  /**
   * The tracked writes a deploy accepted (a 2xx answer) since the last take:
   * what closing the session will put back, for the call that reports them.
   */
  takeLanded(): LandedWrites;
}

/** The most landed writes one note names; the rest are counted. */
const LANDED_NAMED = 5;

export interface LandedWrites {
  /** `METHOD origin/path`, the first {@link LANDED_NAMED} distinct ones. */
  named: string[];
  /** How many landed in all. */
  count: number;
}

/** The pure half of {@link WriteDrain.takeLanded}. */
export function createLanded(): {
  add(write: string): void;
  take(): LandedWrites;
} {
  let named: string[] = [];
  let count = 0;
  return {
    add(write) {
      count++;
      if (named.length < LANDED_NAMED && !named.includes(write))
        named.push(write);
    },
    take() {
      const taken = { named, count };
      named = [];
      count = 0;
      return taken;
    },
  };
}

/**
 * What a call's result says when the session's pages sent writes its close
 * may revert — or `null` when none landed. "May": a tracked write is any
 * unstamped one (`isDrainedWrite`), and only what its handler recorded in an
 * agent-write ledger goes back. Said at the write, because
 * the revert itself happens with nobody waiting on it (an idle close): an
 * agent that turned a setting on through a page and came back later found it
 * off, with nothing saying why (task-1797813666-7uwzgf).
 *
 * No flaw: a session's writes are reverted by design (the deploy's data is
 * the user's), so the constraint cannot be designed away, only said.
 */
export function landedWritesNote(
  landed: LandedWrites,
  idleDeadline: Date,
): string | null {
  if (landed.count === 0) return null;
  const more = landed.count - landed.named.length;
  const names = landed.named.join(", ") + (more > 0 ? ` and ${more} more` : "");
  return `(This session's pages sent ${landed.count === 1 ? "a write" : `${landed.count} writes`} that closing the session may revert: ${names}. What they saved in config documents or prototype picks is put back as it was when the session closes: on browser_close, when this conversation ends, when the browser host restarts, or after 10 minutes without a browser_* call (as of now: ${idleDeadline.toISOString()}). To keep a config value of your own worktree's build past the session, write its override file by hand, in that build's served config generation, instead of through a page (plugins/config_v2/CLAUDE.md, "User overrides" and "Config generations").)`;
}

/** The pure half: a set of outstanding requests and who waits for it to empty. */
export function createInFlight<K>(): {
  add(key: K): void;
  remove(key: K): void;
  pending(): K[];
  /** Resolves `true` once nothing is outstanding, `false` after `timeoutMs`. */
  whenEmpty(timeoutMs: number): Promise<boolean>;
} {
  const outstanding = new Set<K>();
  const waiters = new Set<() => void>();
  return {
    add: (key) => void outstanding.add(key),
    remove(key) {
      if (!outstanding.delete(key) || outstanding.size > 0) return;
      for (const wake of waiters) wake();
    },
    pending: () => [...outstanding],
    whenEmpty(timeoutMs) {
      if (outstanding.size === 0) return Promise.resolve(true);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiters.delete(wake);
          resolve(false);
        }, timeoutMs);
        const wake = () => {
          clearTimeout(timer);
          waiters.delete(wake);
          resolve(true);
        };
        waiters.add(wake);
      });
    },
  };
}

/** Track `context`'s writes to every origin `tracked` accepts. */
export function trackWrites(
  context: BrowserContext,
  tracked: (url: URL) => boolean,
): WriteDrain {
  const inFlight = createInFlight<Request>();
  const landed = createLanded();
  context.on("request", (req) => {
    if (!isDrainedWrite(req.method(), req.headers())) return;
    if (tracked(new URL(req.url()))) inFlight.add(req);
  });
  context.on("requestfinished", (req) => inFlight.remove(req));
  context.on("requestfailed", (req) => inFlight.remove(req));
  context.on("response", (res) => {
    const req = res.request();
    if (!res.ok() || !isDrainedWrite(req.method(), req.headers())) return;
    const url = new URL(req.url());
    if (tracked(url))
      landed.add(`${req.method()} ${url.origin}${url.pathname}`);
  });
  return {
    takeLanded: () => landed.take(),
    async drain(timeoutMs) {
      // Later routes win, so this one sees every request from here on — a
      // debounced write-back whose timer fires mid-drain included.
      await context.route("**/*", (route) => route.abort("blockedbyclient"));
      if (await inFlight.whenEmpty(timeoutMs)) return { kind: "drained" };
      return {
        kind: "timeout",
        pending: inFlight.pending().map((r) => `${r.method()} ${r.url()}`),
      };
    },
  };
}
