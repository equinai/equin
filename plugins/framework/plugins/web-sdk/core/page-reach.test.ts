import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createWorkerRelaunch,
  isCancelledByNavigation,
  loadAcrossReachLoss,
  pageReachRetries,
  type HostReachAnswer,
} from "./page-reach";

// A page realm, as far as page-reach reads one: a window and a document that
// dispatch events, a visible document, an online navigator.
const g = globalThis as Record<string, unknown>;
const saved = { window: g.window, document: g.document };
const onLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
const win = Object.assign(new EventTarget(), {
  location: { origin: "https://equin.test" },
});
const savedFetch = globalThis.fetch;
// The host's answers to come, as the page's fetch gives them: a response (any
// status), or fetch's TypeError for a request that got none. Empty: answered.
let answers: HostReachAnswer[] = [];
let asked = 0;
const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });

beforeAll(() => {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    asked++;
    expect(String(input)).toBe("https://equin.test/");
    expect(init?.method).toBe("HEAD");
    return (answers.shift() ?? "answered") === "answered"
      ? Promise.resolve(new Response(null, { status: 404 }))
      : Promise.reject(new TypeError("Load failed"));
  }) as typeof fetch;
  g.window = win;
  g.document = doc;
  Object.defineProperty(navigator, "onLine", {
    value: true,
    configurable: true,
  });
});
afterAll(() => {
  globalThis.fetch = savedFetch;
  g.window = saved.window;
  g.document = saved.document;
  if (onLine) Object.defineProperty(navigator, "onLine", onLine);
  else delete (navigator as { onLine?: boolean }).onLine;
});

/** Firefox's rejection of an import a navigation cancelled. */
const cancelled = () =>
  new TypeError("error loading dynamically imported module: https://x/a.js");

describe("loadAcrossReachLoss", () => {
  // Firefox cancels every import in flight as a navigation starts, right
  // after `beforeunload` and before `pagehide`, the page still visible
  // (measured in Playwright Firefox). A navigation that stays (a download
  // link) leaves the page here, so it loads the chunk again.
  test("an import cancelled after beforeunload is loaded again", async () => {
    const before = pageReachRetries();
    let calls = 0;
    const value = await loadAcrossReachLoss(() => {
      calls++;
      if (calls === 1) {
        win.dispatchEvent(new Event("beforeunload"));
        return Promise.reject(cancelled());
      }
      return Promise.resolve("module");
    });
    expect(value).toBe("module");
    expect(calls).toBe(2);
    expect(pageReachRetries()).toBe(before + 1);
  });

  test("a fetch failure while the page kept its reach, its host answering, throws once asked again", async () => {
    let calls = 0;
    await expect(
      loadAcrossReachLoss(() => {
        calls++;
        return Promise.reject(cancelled());
      }),
    ).rejects.toThrow("error loading dynamically imported module");
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(2);
  });

  test("a link failure after beforeunload still throws", async () => {
    await expect(
      loadAcrossReachLoss(() => {
        win.dispatchEvent(new Event("beforeunload"));
        return Promise.reject(
          new SyntaxError(
            "The requested module 'https://x/a.js' does not provide an export named 'b'",
          ),
        );
      }),
    ).rejects.toThrow("does not provide an export named");
  });
});

describe("isCancelledByNavigation", () => {
  test("a module fetch failure is a cancel from beforeunload until the visitor acts again", () => {
    win.dispatchEvent(new Event("pointerdown"));
    expect(isCancelledByNavigation(cancelled())).toBe(false);
    win.dispatchEvent(new Event("beforeunload"));
    expect(isCancelledByNavigation(cancelled())).toBe(true);
    // Not a fetch failure: still a crash.
    expect(isCancelledByNavigation(new Error("boom"))).toBe(false);
    // The navigation did not take the page away (a download link).
    win.dispatchEvent(new Event("pointerdown"));
    expect(isCancelledByNavigation(cancelled())).toBe(false);
    // A click while the next page loads, then the page leaves after all.
    win.dispatchEvent(new Event("beforeunload"));
    win.dispatchEvent(new Event("pointerdown"));
    win.dispatchEvent(new Event("pagehide"));
    expect(isCancelledByNavigation(cancelled())).toBe(true);
    // Shown again from the back/forward cache.
    win.dispatchEvent(new Event("pageshow"));
    expect(isCancelledByNavigation(cancelled())).toBe(false);
  });
});

/** WebKit's rejection of an import: it names no module, cancel or failure alike. */
const webkitFailed = () => new TypeError("Importing a module script failed.");

describe("loadAcrossReachLoss with the host probe", () => {
  // WebKit, on a navigation within the site: every import in flight rejects
  // with no beforeunload (iOS), and the page's requests are refused — the host
  // probe gets no answer. The load waits; a page that leaves never settles it.
  test("no answer from the host: the load waits for the next sign of reach, never reported", async () => {
    answers = ["no-answer"];
    asked = 0;
    const before = pageReachRetries();
    let calls = 0;
    let settled = false;
    const loading = loadAcrossReachLoss(() => {
      calls++;
      return calls === 1
        ? Promise.reject(webkitFailed())
        : Promise.resolve("module");
    }).finally(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    expect(calls).toBe(1);
    expect(asked).toBe(1);
    // The page leaves: nothing it fires before going brings the load back.
    win.dispatchEvent(new Event("pagehide"));
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    // The navigation did not take the page away: the visitor points at it.
    win.dispatchEvent(new Event("pointerdown"));
    expect(await loading).toBe("module");
    expect(calls).toBe(2);
    expect(pageReachRetries()).toBe(before + 1);
  });

  // WebKit, on a navigation to another site: no beforeunload, imports
  // rejected, yet the page loads on — asked again, it loads.
  test("the host answers: asked again once, and it loads", async () => {
    answers = ["answered"];
    let calls = 0;
    const value = await loadAcrossReachLoss(() => {
      calls++;
      return calls === 1
        ? Promise.reject(webkitFailed())
        : Promise.resolve("module");
    });
    expect(value).toBe("module");
    expect(calls).toBe(2);
  });

  test("the host answers and the load fails again: thrown", async () => {
    answers = ["answered", "answered"];
    asked = 0;
    let calls = 0;
    await expect(
      loadAcrossReachLoss(() => {
        calls++;
        return Promise.reject(webkitFailed());
      }),
    ).rejects.toThrow("Importing a module script failed.");
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(2);
    expect(asked).toBe(2);
  });

  test("a link failure never asks the host", async () => {
    asked = 0;
    await expect(
      loadAcrossReachLoss(() =>
        Promise.reject(
          new SyntaxError("Importing binding name 'b' is not found."),
        ),
      ),
    ).rejects.toThrow("is not found");
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(0);
  });
});

describe("createWorkerRelaunch", () => {
  const settle = () => new Promise((r) => setTimeout(r, 20));

  // A worker's `error` carries no detail: with no loss of reach seen, the
  // host is asked as for an import (report-1796659491-r8w8xz: Edge, a blip
  // with no event, the imports' retry loaded and the watchdog's was reported).
  test("the host answers: started again once on a new generation, then a second error fails", async () => {
    answers = ["answered", "answered"];
    asked = 0;
    const r = createWorkerRelaunch("test");
    const first = r.launch();
    expect(first.retryWithHostUp).toBe(false);
    let retry: ReturnType<typeof r.launch> | null = null;
    let failed = 0;
    r.recover(first, {
      relaunch: () => {
        retry = r.launch();
      },
      fail: () => failed++,
    });
    // A launch made while the host is asked (a bfcache restore) is already
    // named afresh, never the failed one's name.
    expect(r.launch().generation).toBe(first.generation + 1);
    await settle();
    expect(asked).toBe(1);
    expect(retry).not.toBeNull();
    expect(retry!.generation).toBe(first.generation + 1);
    expect(retry!.retryWithHostUp).toBe(true);
    // A launch made outside the retry is a first try again.
    expect(r.launch().retryWithHostUp).toBe(false);
    r.recover(retry!, {
      relaunch: () => {
        throw new Error("not relaunched");
      },
      fail: () => failed++,
    });
    await settle();
    expect(failed).toBe(1);
    expect(asked).toBe(2);
  });

  test("no answer from the host: started again at the next sign of reach, never failed", async () => {
    answers = ["no-answer"];
    const r = createWorkerRelaunch("test");
    let relaunched = 0;
    let failed = 0;
    r.recover(r.launch(), {
      relaunch: () => relaunched++,
      fail: () => failed++,
    });
    await settle();
    expect(relaunched).toBe(0);
    win.dispatchEvent(new Event("pointerdown"));
    await settle();
    expect(relaunched).toBe(1);
    expect(failed).toBe(0);
  });
});
