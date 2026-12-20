import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@plugins/primitives/plugins/log-channels/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    clientLog: () => {},
  }),
);

// The policy's inputs, driven directly: the verdict, whether the tab is known
// to run the served build, and the page's readiness — and its one output, the
// quiet reload, watched instead of run.
const state = vi.hoisted(() => ({
  update: { kind: "current" } as { kind: string; [k: string]: unknown },
  current: false,
  readiness: {
    holds: [] as { label: string }[],
    engaged: false,
    hidden: false,
  },
  quietReload: vi.fn(() => new Promise<never>(() => {})),
  toast: vi.fn(),
  /** Live reads mounted and not answered yet, and who watches the count. */
  pending: 0,
  pendingListeners: new Set<(pending: number) => void>(),
}));
vi.mock(
  "@plugins/network/plugins/live/plugins/live-state/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    pendingMountSnapshot: () => ({ pending: state.pending }),
    subscribePendingMounts: (listener: (pending: number) => void) => {
      state.pendingListeners.add(listener);
      return () => state.pendingListeners.delete(listener);
    },
  }),
);
vi.mock("../hooks/use-tab-update", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTabUpdate: () => state.update,
}));
vi.mock("../hooks/use-stale-frontend", () => ({
  useStaleFrontend: () => ({
    stale: false,
    current: state.current,
    serverGraph: null,
  }),
}));
vi.mock(
  "@plugins/primitives/plugins/dom/plugins/reload-readiness/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useReloadReadiness: () => state.readiness,
    quietReload: state.quietReload,
  }),
);
vi.mock("@plugins/shell/plugins/notifications/web", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToast: () => state.toast,
}));

import { act, cleanup, render } from "@testing-library/react";
import { UpdatePolicyRoot } from "../components/update-policy-root";
import { IDLE_BEFORE_UPDATE_MS } from "../internal/update-policy";
import { quietUpdate, resetUpdateState } from "../internal/update-state";
import {
  giveBackHiddenTurn,
  HIDDEN_TURN_MAX_MS,
  releaseHiddenTurnWhenLive,
  resetHiddenTurnForTest,
  takeHiddenTurn,
} from "../internal/hidden-turn";
import { createCancellation } from "@plugins/packages/plugins/cancellation/core";
import { markDeferredLoadComplete } from "@plugins/framework/plugins/web-sdk/core";
import { resetDeferredLoadStateForTests } from "@plugins/framework/plugins/web-sdk/core/testing";

/** The page's pending live reads become `n`. */
function setPending(n: number): void {
  state.pending = n;
  for (const l of state.pendingListeners) l(n);
}

/** Web Locks in one realm (jsdom has none): each request waits for the one before it. */
function memoryLocks(): LockManager {
  let tail: Promise<unknown> = Promise.resolve();
  const request = (
    _name: string,
    options: { signal: AbortSignal },
    fn: () => Promise<void>,
  ) => {
    const run = tail.then(() => {
      if (options.signal.aborted) throw options.signal.reason;
      return fn();
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return { request } as unknown as LockManager;
}

/** Another hidden tab took the turn and reloaded: its lock ended with its page, its record stands. */
async function otherTabTookTurn(): Promise<void> {
  await takeHiddenTurn(createCancellation("other tab").signal);
  act(() => void window.dispatchEvent(new Event("pagehide")));
}

/** Let the turn's promises settle. */
const settle = () =>
  act(async () => void (await vi.advanceTimersByTimeAsync(0)));

/** Longer than any wait the policy has: a reload not made by then never is. */
const LONG_AFTER_MS = 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  resetUpdateState();
  state.update = { kind: "current" };
  state.current = false;
  state.readiness = { holds: [], engaged: false, hidden: false };
  state.quietReload.mockClear();
  state.toast.mockClear();
  state.pending = 0;
  state.pendingListeners.clear();
  resetDeferredLoadStateForTests();
  Object.defineProperty(navigator, "locks", {
    value: memoryLocks(),
    configurable: true,
  });
  resetHiddenTurnForTest();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetUpdateState();
  resetHiddenTurnForTest();
});

describe("UpdatePolicyRoot", () => {
  it("a hidden tab with an available update reloads at once when no other hidden tab is updating", async () => {
    state.update = { kind: "available", target: "g2" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    await settle();
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("a hidden tab waits for the turn another hidden tab's update holds, until its page gives it back", async () => {
    // Another tab took the turn and is booting into the new build.
    await otherTabTookTurn();
    state.update = { kind: "available", target: "g2" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    await settle();
    expect(state.quietReload).not.toHaveBeenCalled();
    // Its page's reads answered (none pending here): the turn is given back.
    markDeferredLoadComplete();
    releaseHiddenTurnWhenLive();
    await settle();
    await settle();
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("a turn never given back lapses at its bound", async () => {
    await otherTabTookTurn();
    state.update = { kind: "available", target: "g2" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    await act(
      async () =>
        void (await vi.advanceTimersByTimeAsync(HIDDEN_TURN_MAX_MS - 1)),
    );
    expect(state.quietReload).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("a tab shown while it waits for the turn stops waiting and follows the visible policy", async () => {
    await otherTabTookTurn();
    state.update = { kind: "available", target: "g2" };
    state.readiness = { holds: [], engaged: true, hidden: true };
    const { rerender } = render(<UpdatePolicyRoot />);
    await settle();
    state.readiness = { holds: [], engaged: true, hidden: false };
    rerender(<UpdatePolicyRoot />);
    await act(
      async () => void (await vi.advanceTimersByTimeAsync(HIDDEN_TURN_MAX_MS)),
    );
    expect(state.quietReload).not.toHaveBeenCalled();
  });

  it("a required update of a hidden tab does not wait for the turn", async () => {
    await otherTabTookTurn();
    state.update = { kind: "required", target: "g2", why: "outdated" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    await settle();
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("a page a hidden update loaded keeps the turn until its deferred tier settled and its reads answered", async () => {
    // The page before took the turn and reloaded toward g2 while hidden; its
    // lock ended with it, its record stands.
    await takeHiddenTurn(createCancellation("test").signal);
    quietUpdate("g2", false);
    state.quietReload.mockClear();
    act(() => void window.dispatchEvent(new Event("pagehide")));
    // This page: loaded by that reload, three reads still unanswered.
    state.current = true;
    state.readiness = { holds: [], engaged: false, hidden: true };
    setPending(3);
    render(<UpdatePolicyRoot />);
    await settle();
    let taken = false;
    void takeHiddenTurn(createCancellation("other tab").signal).then(
      () => void (taken = true),
    );
    await settle();
    expect(taken).toBe(false);
    act(() => markDeferredLoadComplete());
    await settle();
    expect(taken).toBe(false);
    act(() => setPending(0));
    await settle();
    await settle();
    expect(taken).toBe(true);
  });

  it("a tab unmounted while it waits for the turn takes nothing and leaves the turn to the next", async () => {
    await otherTabTookTurn();
    state.update = { kind: "available", target: "g2" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    const { unmount } = render(<UpdatePolicyRoot />);
    await settle();
    unmount();
    giveBackHiddenTurn();
    let taken = false;
    void takeHiddenTurn(createCancellation("next tab").signal).then(
      () => void (taken = true),
    );
    await settle();
    await settle();
    expect(taken).toBe(true);
    expect(state.quietReload).not.toHaveBeenCalled();
  });

  it("a visible tab waits until the user has been idle, then reloads", () => {
    state.update = { kind: "available", target: "g2" };
    render(<UpdatePolicyRoot />);
    expect(state.quietReload).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(IDLE_BEFORE_UPDATE_MS - 1));
    expect(state.quietReload).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("an engaged user restarts the idle wait", () => {
    state.update = { kind: "available", target: "g2" };
    const { rerender } = render(<UpdatePolicyRoot />);
    act(() => void vi.advanceTimersByTime(IDLE_BEFORE_UPDATE_MS - 1));
    state.readiness = { holds: [], engaged: true, hidden: false };
    rerender(<UpdatePolicyRoot />);
    state.readiness = { holds: [], engaged: false, hidden: false };
    rerender(<UpdatePolicyRoot />);
    act(() => void vi.advanceTimersByTime(IDLE_BEFORE_UPDATE_MS - 1));
    expect(state.quietReload).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("a held available update never reloads on its own", () => {
    state.update = { kind: "available", target: "g2" };
    state.readiness = {
      holds: [{ label: "Playback" }],
      engaged: false,
      hidden: true,
    };
    render(<UpdatePolicyRoot />);
    act(() => void vi.advanceTimersByTime(LONG_AFTER_MS));
    expect(state.quietReload).not.toHaveBeenCalled();
  });

  it("a required update reloads at once, even with the user engaged", () => {
    state.update = {
      kind: "required",
      why: "outdated",
      count: 1,
      target: "g2",
    };
    state.readiness = { holds: [], engaged: true, hidden: false };
    render(<UpdatePolicyRoot />);
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("a fault never reloads on its own", () => {
    state.update = { kind: "fault", failedPaths: ["apps/x"] };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    act(() => void vi.advanceTimersByTime(LONG_AFTER_MS));
    expect(state.quietReload).not.toHaveBeenCalled();
  });

  it("an update reload that came back behind on the same target does not loop", () => {
    // The page before: reloaded toward g2 while hidden.
    quietUpdate("g2", false);
    state.quietReload.mockClear();
    // This page: still behind, on the same target.
    state.update = { kind: "available", target: "g2" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    act(() => void vi.advanceTimersByTime(LONG_AFTER_MS));
    expect(state.quietReload).not.toHaveBeenCalled();
  });

  it("a newer target after an update reload is a new update", async () => {
    quietUpdate("g2", false);
    state.quietReload.mockClear();
    state.update = { kind: "available", target: "g3" };
    state.readiness = { holds: [], engaged: false, hidden: true };
    render(<UpdatePolicyRoot />);
    await settle();
    expect(state.quietReload).toHaveBeenCalledTimes(1);
  });

  it("after a visible update, says so once the tab is known to have landed", () => {
    quietUpdate("g2", true);
    const { rerender } = render(<UpdatePolicyRoot />);
    expect(state.toast).not.toHaveBeenCalled();
    state.current = true;
    rerender(<UpdatePolicyRoot />);
    expect(state.toast).toHaveBeenCalledTimes(1);
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "announcement",
        title: "Updated to the latest version",
        category: "updates",
      }),
    );
    rerender(<UpdatePolicyRoot />);
    expect(state.toast).toHaveBeenCalledTimes(1);
  });

  it("after a hidden update, says nothing", () => {
    quietUpdate("g2", false);
    state.current = true;
    render(<UpdatePolicyRoot />);
    expect(state.toast).not.toHaveBeenCalled();
  });
});
