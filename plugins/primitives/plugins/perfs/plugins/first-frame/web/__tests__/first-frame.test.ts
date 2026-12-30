import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hideFrame,
  PAINT_BOUND_MS,
  whenFramePainted,
} from "../internal/first-frame";

let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
let visibility: DocumentVisibilityState = "visible";

/** The browser draws one frame: every callback asked for so far runs. */
async function frame(): Promise<void> {
  const due = [...frames.values()];
  frames = new Map();
  for (const run of due) run(0);
  await settled();
}

/** Every promise already settled has been told. */
async function settled(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

const paint = vi.hoisted(() => ({
  record: "untimed" as "recorded" | "awaited" | "untimed",
  listeners: new Set<() => void>(),
  marks: [] as string[],
}));
vi.mock(
  "@plugins/primitives/plugins/perfs/plugins/boot-trace/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    firstPaintRecord: () => paint.record,
    markBootInstant: (id: string) => paint.marks.push(id),
    subscribeBootTrace: (l: () => void) => {
      paint.listeners.add(l);
      return () => paint.listeners.delete(l);
    },
  }),
);

/** A browser that records paints; returns what records the first one. */
function paintTimed(): () => void {
  paint.record = "awaited";
  return () => {
    paint.record = "recorded";
    for (const l of [...paint.listeners]) l();
  };
}

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

/** Starts waiting, and says whether the wait is over. */
function wait(): () => boolean {
  let done = false;
  void whenFramePainted().then(() => (done = true));
  return () => done;
}

beforeEach(() => {
  frames = new Map();
  visibility = "visible";
  paint.record = "untimed";
  paint.marks.length = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(nextFrame, run);
    return nextFrame++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal(
    "CSSStyleSheet",
    class {
      replaceSync(): void {}
    },
  );
  Object.defineProperty(document, "adoptedStyleSheets", {
    configurable: true,
    writable: true,
    value: [],
  });
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("whenFramePainted", () => {
  it("waits for a drawn frame, not for its callback", async () => {
    const painted = wait();
    await settled();
    expect(painted()).toBe(false);
    // Runs before that frame is drawn.
    await frame();
    expect(painted()).toBe(false);
    await frame();
    expect(painted()).toBe(true);
  });

  it("does not count the frames drawn while the document is hidden", async () => {
    const show = hideFrame();
    const painted = wait();
    for (let i = 0; i < 5; i++) await frame();
    expect(painted()).toBe(false);
    show();
    await frame();
    expect(painted()).toBe(false);
    await frame();
    expect(painted()).toBe(true);
  });

  it("starts over when the document is hidden between its two frames", async () => {
    const painted = wait();
    await frame();
    const show = hideFrame();
    await frame();
    await frame();
    expect(painted()).toBe(false);
    show();
    await frame();
    await frame();
    expect(painted()).toBe(true);
  });

  it("waits for every hide, and a second release releases nothing else", async () => {
    const showA = hideFrame();
    const showB = hideFrame();
    const painted = wait();
    showA();
    showA();
    expect(document.adoptedStyleSheets.length).toBe(1);
    await frame();
    await frame();
    expect(painted()).toBe(false);
    showB();
    expect(document.adoptedStyleSheets.length).toBe(0);
    await frame();
    await frame();
    expect(painted()).toBe(true);
  });

  it("does not wait in a page nobody sees, nor once one waiting gets hidden", async () => {
    visibility = "hidden";
    const background = wait();
    await settled();
    expect(background()).toBe(true);

    visibility = "visible";
    const show = hideFrame();
    const left = wait();
    await frame();
    expect(left()).toBe(false);
    setVisibility("hidden");
    await settled();
    expect(left()).toBe(true);
    show();
  });

  it("waits for the browser to record the first paint", async () => {
    const record = paintTimed();
    const painted = wait();
    for (let i = 0; i < 5; i++) await frame();
    expect(painted()).toBe(false);
    record();
    await settled();
    expect(painted()).toBe(true);
  });

  it("still waits for its own frame when a paint is already on record", async () => {
    paintTimed()();
    const painted = wait();
    await frame();
    expect(painted()).toBe(false);
    await frame();
    expect(painted()).toBe(true);
  });

  it("stops waiting for a record a page with nothing to draw never gets", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      paintTimed();
      const painted = wait();
      await frame();
      await frame();
      vi.advanceTimersByTime(PAINT_BOUND_MS - 1);
      await settled();
      expect(painted()).toBe(false);
      vi.advanceTimersByTime(1);
      await settled();
      expect(painted()).toBe(true);
      expect(paint.marks).toEqual(["first-frame-unpainted"]);
      expect(paint.listeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting in a visible page the browser draws no frame for", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const show = hideFrame();
      const painted = wait();
      vi.advanceTimersByTime(PAINT_BOUND_MS * 2);
      await settled();
      // Counted from when the document is shown.
      expect(painted()).toBe(false);
      show();
      vi.advanceTimersByTime(PAINT_BOUND_MS);
      await settled();
      expect(painted()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not settle on a paint recorded while the document is hidden again", async () => {
    const record = paintTimed();
    const painted = wait();
    await frame();
    await frame();
    const show = hideFrame();
    record();
    await settled();
    expect(painted()).toBe(false);
    show();
    await frame();
    await frame();
    expect(painted()).toBe(true);
    expect(paint.listeners.size).toBe(0);
  });
});
