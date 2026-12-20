import { describe, expect, it } from "bun:test";
import { holdScreenAwake, type WakeLockHost } from "./screen-wake-lock";

/** A wake lock and a document, as far as the hold reads them. */
function fakeHost(opts: { refuse?: boolean } = {}) {
  const sentinels: { released: boolean; release: () => Promise<void> }[] = [];
  const listeners = new Set<() => void>();
  let visibility: DocumentVisibilityState = "visible";
  const host: WakeLockHost = {
    wakeLock: {
      request: () => {
        if (opts.refuse)
          return Promise.reject(new DOMException("no", "NotAllowedError"));
        const s = {
          released: false,
          release: () => ((s.released = true), Promise.resolve()),
        };
        sentinels.push(s);
        return Promise.resolve(s);
      },
    } as unknown as WakeLock,
    document: {
      get visibilityState() {
        return visibility;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    } as unknown as WakeLockHost["document"],
  };
  const setVisibility = (v: DocumentVisibilityState) => {
    visibility = v;
    // The browser drops the lock on hide.
    if (v === "hidden") for (const s of sentinels) s.released = true;
    for (const fn of listeners) fn();
  };
  return { host, sentinels, listeners, setVisibility };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("holdScreenAwake", () => {
  it("holds the lock until released", async () => {
    const f = fakeHost();
    const release = holdScreenAwake(f.host);
    await tick();
    expect(f.sentinels.map((s) => s.released)).toEqual([false]);
    release();
    expect(f.sentinels.map((s) => s.released)).toEqual([true]);
    expect(f.listeners.size).toBe(0);
  });

  it("takes the lock again when the page is shown after a hide", async () => {
    const f = fakeHost();
    const release = holdScreenAwake(f.host);
    await tick();
    f.setVisibility("hidden");
    await tick();
    expect(f.sentinels).toHaveLength(1);
    f.setVisibility("visible");
    await tick();
    expect(f.sentinels.map((s) => s.released)).toEqual([true, false]);
    release();
  });

  it("releases a lock granted after the hold was already released", async () => {
    const f = fakeHost();
    const release = holdScreenAwake(f.host);
    release();
    await tick();
    expect(f.sentinels.map((s) => s.released)).toEqual([true]);
  });

  it("treats a refusal as an answer, not an error", async () => {
    const f = fakeHost({ refuse: true });
    const release = holdScreenAwake(f.host);
    await tick();
    expect(f.sentinels).toHaveLength(0);
    release();
  });

  it("holds nothing where the browser has no wake lock", () => {
    const f = fakeHost();
    const release = holdScreenAwake({ ...f.host, wakeLock: undefined });
    expect(f.listeners.size).toBe(0);
    release();
  });
});
