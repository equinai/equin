/**
 * `attachFrameServing` where the Service Worker does not start: whose failure
 * each one is, told once, and never a rejection. (Serving itself:
 * `demo/scope`'s `demo-scope.test.tsx`.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachFrameServing, type FrameServingError } from "../frame-serving";

const SCRIPT = "http://localhost/artifacts/test-host/frames-sw.js";

const dropped = () => new TypeError("An unknown error occurred");

function worker(state: string) {
  return {
    state,
    scriptURL: SCRIPT,
    postMessage: vi.fn(),
    addEventListener() {},
    removeEventListener() {},
  };
}

/** `register` answers `attempts` in turn (the last one from then on). */
function stubRegister(...attempts: (() => Promise<unknown>)[]) {
  const register = vi.fn(() =>
    (attempts.length > 1 ? attempts.shift()! : attempts[0]!)(),
  );
  Object.defineProperty(navigator, "serviceWorker", {
    value: {
      register,
      addEventListener() {},
      removeEventListener() {},
      startMessages() {},
    },
    configurable: true,
  });
  return register;
}

const registered = (state: string) => {
  const active = worker(state);
  return {
    active,
    answer: () =>
      Promise.resolve({ active, waiting: null, installing: null, scope: "" }),
  };
};

const script = (status: number, type: string) => () =>
  Promise.resolve(
    new Response("x", { status, headers: { "Content-Type": type } }),
  );

function attach() {
  const failures: FrameServingError[] = [];
  const end = new MessageChannel().port1;
  const framing = attachFrameServing(end, SCRIPT, (e) => failures.push(e));
  return { framing, failures };
}

beforeEach(() => {
  // No Web Locks: nothing held, no other build's scope dropped.
  Object.defineProperty(navigator, "locks", {
    value: undefined,
    configurable: true,
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
  Reflect.deleteProperty(navigator, "locks");
});

describe("attachFrameServing, the Service Worker not starting", () => {
  it.each([
    [
      "the page cannot fetch it either",
      () => Promise.reject(dropped()),
      "unreachable",
      1,
    ],
    ["it is missing", script(404, "text/plain"), "broken", 1],
    [
      "it is redirected, which no browser follows for a Service Worker",
      () =>
        Promise.resolve({
          type: "opaqueredirect",
          status: 0,
          ok: false,
          headers: new Headers(),
          body: null,
        }),
      "broken",
      1,
    ],
    ["it is not a script", script(200, "text/html"), "broken", 1],
    [
      "refused twice, though served",
      script(200, "text/javascript"),
      "broken",
      2,
    ],
  ])("%s", async (_what, fetched, blame, registrations) => {
    vi.stubGlobal("fetch", fetched);
    const register = stubRegister(() => Promise.reject(dropped()));
    const { framing, failures } = attach();
    const frames = await framing.within(1_000);
    expect(frames).toMatchObject({ kind: "failed", error: { blame } });
    expect(failures.map((f) => f.blame)).toEqual([blame]);
    expect(register).toHaveBeenCalledTimes(registrations);
  });

  it("a script served as another type is ours, though Chromium words it a SecurityError", async () => {
    vi.stubGlobal("fetch", script(200, "text/html"));
    stubRegister(() =>
      Promise.reject(
        new DOMException("unsupported MIME type", "SecurityError"),
      ),
    );
    const { framing } = attach();
    expect(await framing.within(1_000)).toMatchObject({
      kind: "failed",
      error: { blame: "broken" },
    });
  });

  it("a browser that refuses Service Workers is unsupported, and no failure", async () => {
    vi.stubGlobal("fetch", script(200, "text/javascript"));
    stubRegister(() =>
      Promise.reject(new DOMException("insecure", "SecurityError")),
    );
    const { framing, failures } = attach();
    expect((await framing.within(1_000)).kind).toBe("unsupported");
    expect(failures).toEqual([]);
  });

  it("one dropped request: registered again, and served", async () => {
    vi.stubGlobal("fetch", script(200, "text/javascript"));
    stubRegister(
      () => Promise.reject(dropped()),
      registered("activated").answer,
    );
    const { framing, failures } = attach();
    const frames = await framing.within(1_000);
    expect(failures.map(String)).toEqual([]);
    expect(frames.kind).toBe("serving");
  });

  it("a Service Worker that replaced the first one is handed the port it asks for", async () => {
    const first = registered("activated");
    stubRegister(first.answer);
    let ask!: (event: unknown) => void;
    navigator.serviceWorker.addEventListener = (
      _type: string,
      listener: unknown,
    ) => {
      ask = listener as typeof ask;
    };
    const { framing } = attach();
    await framing.within(1_000);
    const { serverId } = first.active.postMessage.mock.calls[0]![0] as {
      serverId: string;
    };
    const next = worker("activated");
    ask({ data: { t: "need-port", serverId }, source: next });
    framing.detach();
    const told = (w: typeof next) =>
      w.postMessage.mock.calls.map(([m]) => (m as { t: string }).t);
    expect(told(next)).toEqual(["attach", "detach"]);
    expect(told(first.active)).toEqual(["attach"]);
  });

  it("a worker already redundant is a failure, never a wait", async () => {
    vi.stubGlobal("fetch", script(200, "text/javascript"));
    stubRegister(registered("redundant").answer);
    const { framing } = attach();
    expect(await framing.within(1_000)).toMatchObject({
      kind: "failed",
      error: { blame: "broken" },
    });
  });

  it("a script that never comes is given up on; one that starts after that is let go", async () => {
    const late = registered("activated");
    let arrive!: (registration: unknown) => void;
    stubRegister(() => new Promise((resolve) => (arrive = resolve)));
    const { framing, failures } = attach();
    expect(await framing.within(10)).toMatchObject({
      kind: "failed",
      error: { blame: "late", name: "FrameWorkerLate" },
    });
    expect(failures).toHaveLength(1);
    arrive(await late.answer());
    await vi.waitFor(() =>
      expect(
        late.active.postMessage.mock.calls.map(([m]) => (m as { t: string }).t),
      ).toEqual(["attach", "detach"]),
    );
  });

  it("detached before it fails: nobody is told", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(dropped()));
    stubRegister(() => Promise.reject(dropped()));
    const { framing, failures } = attach();
    framing.detach();
    await framing.within(1_000);
    expect(failures).toEqual([]);
  });
});
