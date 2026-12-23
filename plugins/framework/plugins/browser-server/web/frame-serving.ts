// Frame serving, the page's half: register a browser host's frame-serving
// Service Worker (`frames-sw.ts`), wait for it to be active, and hand it a
// port the host's worker answers on — so a frame document of that server
// loads by URL (`Transport.content`). The page itself stays outside the
// scope, never controlled: only frame documents reach the Service Worker.

import {
  armAwakeDeadline,
  awakeTimeoutSignal,
} from "@plugins/packages/plugins/deadline/core";
import {
  locksRefused,
  webLocks,
} from "@plugins/primitives/plugins/dom/plugins/web-locks/core";
import { attachPort, type PortEnd } from "../core";
import {
  framesScope,
  isFramesScope,
  type FromFramesSw,
  type ToFramesSw,
} from "./frames-protocol";

/** Whether a browser server's frames can be served by URL here. */
export type FrameServing =
  | {
      kind: "serving";
      /** `Transport.content`'s URLs: the path prefix in front of the server's `/api/…` paths. */
      frameBase: string;
    }
  | {
      kind: "unsupported";
      /** Why (no Service Worker in this browser or context). */
      reason: string;
    }
  | {
      /** This browser has Service Workers, and ours did not start. */
      kind: "failed";
      error: FrameServingError;
    };

/**
 * Whose failure it is:
 * - `unreachable` — the page cannot fetch the script either: the visitor's
 *   network;
 * - `late` — nothing answered in the time the caller gave it;
 * - `broken` — ours: the script is missing, is not a script, or would not
 *   start twice though the page could fetch it in between; or this code threw.
 */
export type FrameServingCause = "unreachable" | "late" | "broken";

const ERROR_NAMES: Record<FrameServingCause, string> = {
  unreachable: "FrameWorkerUnreachable",
  late: "FrameWorkerLate",
  broken: "FrameWorkerError",
};

/** Why the frame-serving Service Worker did not start; its `name` says whose failure it is. */
export class FrameServingError extends Error {
  readonly blame: FrameServingCause;
  constructor(
    blame: FrameServingCause,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`frame serving: ${message}`, options);
    this.name = ERROR_NAMES[blame];
    this.blame = blame;
  }
}

/** One server's frame serving, from the attach until `detach`. */
export interface FrameAttachment {
  /**
   * What came of it — never a rejection. Waits at most `ms` more: a script the
   * network holds up is given up on (`failed`, `late`) and detached.
   */
  within(ms: number): Promise<FrameServing>;
  /**
   * The server is gone, or nobody waits any more: the Service Worker drops its
   * port and the page stops answering for it — now, or as soon as it starts.
   * Nothing is reported from here on.
   */
  detach(): void;
}

/** A settled attempt, and what undoes it. */
interface Attempt {
  frames: FrameServing;
  release(): void;
}

const NOTHING_HELD = (): void => undefined;

/** How long the page's own request for the script may take: it only tells whose failure it is. */
const SCRIPT_PROBE_MS = 5_000;

/**
 * Serve the frames of the server in `worker` (a `Worker` running
 * `serveOverPort`) through the Service Worker at `serviceWorkerUrl` (its
 * host module's `serviceWorkerUrl`): registered on its scope and awaited
 * until `activated` (never `navigator.serviceWorker.ready`, which waits for a
 * worker controlling THIS page — it never will), then handed one end of a
 * channel whose other end the server answers on, under a fresh server id —
 * and a fresh one again whenever the Service Worker, restarted, asks.
 * Registrations an earlier build left (`/artifacts/<dir>/frames/`) are
 * dropped once no tab serves through them: each serving page holds a shared
 * Web Lock named by its scope until it detaches (or closes), so a tab still
 * running an older build keeps its frames. Runs alongside the host's boot: the
 * worker queues the port's requests until its graph is up.
 *
 * Frames are an optional part of a host, so nothing here can fail its boot:
 * the attachment is no promise, and `within` resolves with a state. `onFailed`
 * hears a failure once, whoever waits or does not.
 *
 * `unsupported` where this browser or context has no Service Worker (an
 * insecure origin, a private window that refuses registration, an automated
 * browser that blocks it).
 */
export function attachFrameServing(
  worker: PortEnd,
  serviceWorkerUrl: string,
  onFailed: (error: FrameServingError) => void,
): FrameAttachment {
  let detached = false;
  let release: (() => void) | null = null;
  const settled = attempt(worker, serviceWorkerUrl).then((done) => {
    if (detached) {
      done.release();
      return done.frames;
    }
    release = done.release;
    if (done.frames.kind === "failed") onFailed(done.frames.error);
    return done.frames;
  });
  const detach = () => {
    detached = true;
    release?.();
    release = null;
  };
  return {
    detach,
    within: (ms) =>
      new Promise((resolve) => {
        const cancel = armAwakeDeadline(ms, () => {
          const error = new FrameServingError(
            "late",
            `the Service Worker had not started ${ms} ms after its server was ready`,
          );
          if (!detached) onFailed(error);
          detach();
          resolve({ kind: "failed", error });
        });
        void settled.then((frames) => {
          cancel();
          resolve(frames);
        });
      }),
  };
}

/** One attempt at serving, whatever comes of it: a throw in here is a `broken` failure, never a rejection. */
async function attempt(
  worker: PortEnd,
  serviceWorkerUrl: string,
): Promise<Attempt> {
  if (!("serviceWorker" in navigator)) {
    return {
      frames: {
        kind: "unsupported",
        reason: "this browser offers no Service Worker here",
      },
      release: NOTHING_HELD,
    };
  }
  let releaseScope = NOTHING_HELD;
  try {
    const scope = framesScope(serviceWorkerUrl);
    // Held before the registration exists, so no other tab's GC can drop it
    // between its registration and its first frame.
    releaseScope = await holdScope(scope);
    const started = await startServiceWorker(serviceWorkerUrl, scope);
    if (started.kind === "active") {
      // Housekeeping, beside the serving: one that throws is an uncaught error
      // of its own, and costs this page no frame.
      void dropStaleScopes(navigator.serviceWorker, scope);
      return serveThrough(started.worker, worker, scope, releaseScope);
    }
    releaseScope();
    return { frames: started, release: NOTHING_HELD };
  } catch (err) {
    releaseScope();
    return {
      frames: {
        kind: "failed",
        error: new FrameServingError("broken", String(err), { cause: err }),
      },
      release: NOTHING_HELD,
    };
  }
}

/**
 * The Service Worker at `url`, active on `scope`. The browser words a script
 * it could not fetch, one we do not serve and one that throws each its own
 * way, so a refusal is never judged by its sentence: the page asks for the
 * script itself. Served to the page, the refusal may have been one dropped
 * request — registered once more, and a second refusal is the script's.
 */
async function startServiceWorker(
  url: string,
  scope: string,
): Promise<
  | { kind: "active"; worker: ServiceWorker }
  | Exclude<FrameServing, { kind: "serving" }>
> {
  const container = navigator.serviceWorker;
  let refusedBefore = false;
  for (;;) {
    try {
      // Typed wider than the DOM's: a context that blocks Service Workers by
      // replacing `register` (Playwright's `serviceWorkers: "block"` — the
      // agent browser, the thumbnail renderer) resolves it with nothing at all.
      const registration: ServiceWorkerRegistration | undefined =
        await container.register(url, { scope });
      if (registration === undefined) {
        return {
          kind: "unsupported",
          reason: "this context blocks Service Worker registration",
        };
      }
      return { kind: "active", worker: await activated(registration) };
    } catch (err) {
      const script = await askForScript(url);
      if (script.kind === "refused") {
        return failed(
          "broken",
          `${url} was answered ${script.answer} (${String(err)})`,
          err,
        );
      }
      // A context that refuses Service Workers (Firefox private windows).
      // Asked after the script: Chromium words a script served as another
      // type as a SecurityError too.
      if (err instanceof DOMException && err.name === "SecurityError") {
        return { kind: "unsupported", reason: err.message };
      }
      if (script.kind === "unreachable") {
        return failed(
          "unreachable",
          `the page cannot fetch ${url} (${script.why}; ${String(err)})`,
          err,
        );
      }
      if (refusedBefore) {
        return failed(
          "broken",
          `the Service Worker at ${url} did not start twice, though the page could fetch it (${String(err)})`,
          err,
        );
      }
      refusedBefore = true;
      console.warn(
        "[browser-server] the frame-serving Service Worker did not start, and the page can fetch its script — registering it once more",
        err,
      );
    }
  }
}

function failed(
  blame: FrameServingCause,
  message: string,
  cause: unknown,
): FrameServing & { kind: "failed" } {
  return {
    kind: "failed",
    error: new FrameServingError(blame, message, { cause }),
  };
}

/** What the page gets when it asks for the script itself, past every cache. */
async function askForScript(
  url: string,
): Promise<
  | { kind: "served" }
  | { kind: "refused"; answer: string }
  | { kind: "unreachable"; why: string }
> {
  const bound = awakeTimeoutSignal(SCRIPT_PROBE_MS);
  let res: Response;
  try {
    // Never followed: a browser refuses a Service Worker script that redirects.
    res = await fetch(url, {
      cache: "no-store",
      redirect: "manual",
      signal: bound,
    });
    // Only the head is asked about.
    await res.body?.cancel();
  } catch (err) {
    // fetch's one rejection for a request that got no answer; else the bound's.
    if (err instanceof TypeError || bound.aborted) {
      return { kind: "unreachable", why: String(err) };
    }
    throw err;
  }
  const type = res.headers.get("Content-Type") ?? "no type";
  if (res.type === "opaqueredirect") {
    return { kind: "refused", answer: "a redirect" };
  }
  if (!res.ok) return { kind: "refused", answer: `HTTP ${res.status}` };
  if (!/javascript/i.test(type)) return { kind: "refused", answer: type };
  return { kind: "served" };
}

/**
 * Hands `active` a port `worker` answers on, now, and one to whichever Service
 * Worker asks later: the browser may have replaced `active` since (a new
 * version of the script, found as a frame navigated), and what is posted to a
 * replaced worker goes nowhere. `releaseScope` runs on release.
 */
function serveThrough(
  active: ServiceWorker,
  worker: PortEnd,
  scope: string,
  releaseScope: () => void,
): Attempt {
  const container = navigator.serviceWorker;
  const serverId = globalThis.crypto.randomUUID();
  /** The Service Worker holding this server's port. */
  let holder = active;
  const post = (msg: ToFramesSw, transfer: Transferable[] = []) =>
    holder.postMessage(msg, transfer);
  const handPort = () => {
    const channel = new MessageChannel();
    attachPort(worker, channel.port1);
    post({ t: "attach", serverId, port: channel.port2 }, [channel.port2]);
  };
  const onMessage = (event: MessageEvent<FromFramesSw>) => {
    // `need-port`, the one thing a Service Worker asks; for this server only.
    if (event.data.serverId !== serverId) return;
    // Only a Service Worker posts to a page's container: the asker is the source.
    holder = event.source as ServiceWorker;
    handPort();
  };
  container.addEventListener("message", onMessage);
  // Messages to a page's container wait for this (or an `onmessage`).
  container.startMessages();
  handPort();
  return {
    frames: {
      kind: "serving",
      frameBase: `${new URL(scope).pathname}${serverId}`,
    },
    release() {
      container.removeEventListener("message", onMessage);
      post({ t: "detach", serverId });
      releaseScope();
    },
  };
}

/** The registration's worker, once `activated`; throws when it turns redundant (its script failed). */
async function activated(
  registration: ServiceWorkerRegistration,
): Promise<ServiceWorker> {
  const worker =
    registration.active ?? registration.waiting ?? registration.installing;
  if (worker === null) {
    throw new Error(`the registration at ${registration.scope} has no worker`);
  }
  return new Promise<ServiceWorker>((resolve, reject) => {
    // Read once now too: a worker already redundant changes state no more.
    const read = () => {
      if (worker.state !== "activated" && worker.state !== "redundant") return;
      worker.removeEventListener("statechange", read);
      if (worker.state === "activated") resolve(worker);
      else
        reject(
          new Error(
            `the Service Worker at ${worker.scriptURL} failed to install`,
          ),
        );
    };
    worker.addEventListener("statechange", read);
    read();
  });
}

/** The Web Lock a page serving frames through `scope` holds. */
const scopeLockName = (scope: string): string => `frames-scope ${scope}`;

/**
 * Hold `scope`'s lock, shared, until the returned release: what tells another
 * tab's {@link dropStaleScopes} this scope is still in use. Resolves once held,
 * so a page serves only under a scope no GC can miss. Without Web Locks (a test
 * DOM, iOS Lockdown Mode, some webviews) there is nothing to hold, and no GC
 * runs either.
 */
async function holdScope(scope: string): Promise<() => void> {
  const lockHere = webLocks();
  if (lockHere.kind === "unsupported") return NOTHING_HELD;
  return new Promise<() => void>((held, refused) => {
    lockHere.locks
      .request(
        scopeLockName(scope),
        { mode: "shared" },
        () => new Promise<void>((release) => held(release)),
      )
      // Before it was held (once held, only our release settles it): a browser
      // that refuses Web Locks is one without them.
      .catch((err: unknown) => {
        if (locksRefused(err)) held(NOTHING_HELD);
        else refused(err);
      });
  });
}

/**
 * Unregister every frame-serving scope but `current` that no tab holds — each
 * build has its own scope (its artifact dir is content-addressed), and a tab
 * still on an older build serves its frames through that build's. Skipped
 * without Web Locks: who still uses a scope cannot be known, and a dormant
 * registration costs less than a tab whose frames stop loading.
 */
async function dropStaleScopes(
  container: ServiceWorkerContainer,
  current: string,
): Promise<void> {
  const lockHere = webLocks();
  if (lockHere.kind === "unsupported") return;
  let locks: LockManagerSnapshot;
  try {
    locks = await lockHere.locks.query();
  } catch (err) {
    if (locksRefused(err)) return;
    throw err;
  }
  const inUse = new Set(
    [...(locks.held ?? []), ...(locks.pending ?? [])].map((l) => l.name),
  );
  const registrations = await container.getRegistrations();
  await Promise.all(
    registrations
      .filter(
        (r) =>
          r.scope !== current &&
          isFramesScope(r.scope) &&
          !inUse.has(scopeLockName(r.scope)),
      )
      .map((r) => r.unregister()),
  );
}
