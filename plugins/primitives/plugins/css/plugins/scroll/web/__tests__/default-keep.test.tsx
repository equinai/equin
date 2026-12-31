import { afterEach, describe, expect, it, vi } from "vitest";
import { StrictMode, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import {
  KeptScrollContent,
  useStickyScroll,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import {
  forgetKeepScope,
  KeepScope,
} from "@plugins/primitives/plugins/kept-state/web";
import { hash53 } from "@plugins/packages/plugins/string-hash/core";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { writeEntryUnchecked } from "@plugins/primitives/plugins/dom/plugins/web-storage/web/testing";
import { PopupSurface } from "@plugins/primitives/plugins/overlay/plugins/popup-open/web";
import type { ScrollSite } from "../../core";
import { Scroll } from "../index";

// A SCROLLER IS KEPT BY DEFAULT, UNDER ITS CALL SITE.
//
// The build writes `keep={{ kind: "site", site }}` on every `<Scroll>` written
// without one (`vite/index.ts`); jsdom runs no build pass, so these tests write
// the stamp as the build would.

const site = (s: string): ScrollSite => ({ kind: "site", site: s });

// A place (kept-state's `KeepScope`, here one tab) showing `scope`: what a
// pane instance is to its scrollers.
function KeptPlace({
  scope,
  children,
}: {
  scope: string;
  children: ReactNode;
}) {
  return (
    <KeepScope segment="t:test">
      <KeptScrollContent content={scope}>{children}</KeptScrollContent>
    </KeepScope>
  );
}

/** The view pool's entry of the scroller `name` of the content `scope`. */
const entryId = (scope: string, name: string) =>
  `kept/t:test|auto-scroll.offset#${hash53(scope).toString(36)}.${name}`;

function keptKeys(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll("[data-scroller]")].map((el) =>
    el.getAttribute("data-scroll-kept"),
  );
}

afterEach(() => cleanup());

// The follower watches its bottom sentinel; jsdom has no IntersectionObserver,
// and nothing here scrolls.
vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  },
);

describe("Scroll's default keep", () => {
  it("keeps under its call site in the place", () => {
    const view = render(
      <KeptPlace scope="pane-1">
        <Scroll keep={site("a.tsx#A#0")} />
      </KeptPlace>,
    );
    expect(keptKeys(view.container)).toEqual(["t:test|pane-1#a.tsx#A#0"]);
  });

  it("a scroller mounted again in the same document opens where it was left (a pane returned to)", async () => {
    // jsdom lays nothing out: give the scroller room to scroll.
    const sized = (el: HTMLElement | null) => {
      if (!el) return;
      Object.defineProperty(el, "scrollHeight", {
        configurable: true,
        value: 2000,
      });
      Object.defineProperty(el, "clientHeight", {
        configurable: true,
        value: 400,
      });
    };
    const mount = (scope: string) =>
      render(
        <KeptPlace scope={scope}>
          <Scroll keep={site("a.tsx#Back#0")} ref={sized} />
        </KeptPlace>,
      );
    const scroller = (view: ReturnType<typeof render>) =>
      view.container.querySelector<HTMLElement>("[data-scroller]")!;
    const first = mount("pane-back");
    scroller(first).scrollTop = 600;
    // Leaving the pane unmounts its scroller, which saves where it was.
    first.unmount();
    // Coming back (Back, a parent's back button): the same place, so the
    // same key — restored with no reload in between.
    const again = scroller(mount("pane-back"));
    await Promise.resolve();
    expect(again.scrollTop).toBe(600);
    // Another place (a newly opened pane instance) has no entry: its top.
    const fresh = scroller(mount("pane-fresh"));
    await Promise.resolve();
    expect(fresh.scrollTop).toBe(0);
  });

  it("a scroller that stays mounted keeps the reader's offset when its place shows something else and back (a filter in the address)", async () => {
    const sized = (el: HTMLElement | null) => {
      if (!el) return;
      Object.defineProperty(el, "scrollHeight", {
        configurable: true,
        value: 2000,
      });
      Object.defineProperty(el, "clientHeight", {
        configurable: true,
        value: 400,
      });
    };
    const at = (scope: string) => (
      <KeptPlace scope={scope}>
        <Scroll keep={site("a.tsx#Tree#0")} ref={sized} />
      </KeptPlace>
    );
    const view = render(at("no-filter"));
    const scroller = () =>
      view.container.querySelector<HTMLElement>("[data-scroller]")!;
    const scrollTo = (top: number) => {
      scroller().dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      scroller().scrollTop = top;
      scroller().dispatchEvent(new Event("scroll"));
    };
    scrollTo(600);
    // A tag picked: another address, the same scroller. Then the reader scrolls.
    view.rerender(at("tag"));
    await Promise.resolve();
    expect(scroller().scrollTop).toBe(600);
    scrollTo(100);
    // Unpicked: the first address again, which has an entry (600).
    view.rerender(at("no-filter"));
    await Promise.resolve();
    expect(scroller().scrollTop).toBe(100);
    // And a return to the place opens where the reader was, not at 600.
    view.unmount();
    const back = render(at("no-filter"));
    await Promise.resolve();
    expect(
      back.container.querySelector<HTMLElement>("[data-scroller]")!.scrollTop,
    ).toBe(100);
  });

  it("a closed place takes its scrollers' offsets with it (forgetKeepScope), the close's own unmount included", async () => {
    const sized = (el: HTMLElement | null) => {
      if (!el) return;
      Object.defineProperty(el, "scrollHeight", {
        configurable: true,
        value: 2000,
      });
      Object.defineProperty(el, "clientHeight", {
        configurable: true,
        value: 400,
      });
    };
    const mount = () =>
      render(
        <KeepScope segment="p:closing">
          <KeptScrollContent content="page">
            <Scroll keep={site("a.tsx#Closed#0")} ref={sized} />
          </KeptScrollContent>
        </KeepScope>,
      );
    const scroller = (view: ReturnType<typeof render>) =>
      view.container.querySelector<HTMLElement>("[data-scroller]")!;
    const first = mount();
    scroller(first).scrollTop = 600;
    // Left and returned to: restored.
    first.unmount();
    const second = mount();
    await Promise.resolve();
    expect(scroller(second).scrollTop).toBe(600);
    // Closed for good: the pane store forgets the place, then it unmounts —
    // and the scroller's save on unmount must not put the entry back.
    forgetKeepScope("p:closing");
    second.unmount();
    // The same instance back (the browser's Back to the closed pane): its
    // top, like the rest of its view state.
    const third = scroller(mount());
    await Promise.resolve();
    expect(third.scrollTop).toBe(0);
  });

  it("a scroller taking over its call site in a place that stayed mounted opens at its top (a card closed, the next opened)", async () => {
    const sized = (el: HTMLElement | null) => {
      if (!el) return;
      Object.defineProperty(el, "scrollHeight", {
        configurable: true,
        value: 2000,
      });
      Object.defineProperty(el, "clientHeight", {
        configurable: true,
        value: 400,
      });
    };
    // The card on show is component state: not in the place's key.
    function Cards({ show }: { show: string | null }) {
      return (
        <KeptPlace scope="pane-cards">
          {show !== null && (
            <Scroll key={show} keep={site("a.tsx#Card#1")} ref={sized} />
          )}
        </KeptPlace>
      );
    }
    const view = render(<Cards show="a" />);
    const scroller = () =>
      view.container.querySelector<HTMLElement>("[data-scroller]")!;
    scroller().scrollTop = 600;
    // Closed, then another opened — and swapped in one commit.
    view.rerender(<Cards show={null} />);
    view.rerender(<Cards show="b" />);
    await Promise.resolve();
    expect(scroller().scrollTop).toBe(0);
    scroller().scrollTop = 300;
    view.rerender(<Cards show="c" />);
    await Promise.resolve();
    expect(scroller().scrollTop).toBe(0);
    // The place unmounted and came back (its pane returned to): what the
    // card on show last saved is restored.
    scroller().scrollTop = 450;
    view.unmount();
    const back = render(<Cards show="c" />);
    await Promise.resolve();
    expect(
      back.container.querySelector<HTMLElement>("[data-scroller]")!.scrollTop,
    ).toBe(450);
  });

  it("one call site rendered more than once in a scope keeps nothing, and throws nothing", () => {
    function Rows({ n }: { n: number }) {
      return (
        <KeptPlace scope="pane-2">
          {Array.from({ length: n }, (_, i) => (
            <Scroll key={i} keep={site("a.tsx#Rows#0")} />
          ))}
        </KeptPlace>
      );
    }
    const view = render(<Rows n={1} />);
    // Alone, it keeps.
    expect(keptKeys(view.container)).toEqual(["t:test|pane-2#a.tsx#Rows#0"]);
    // A second instance: neither can be told apart across a reload.
    view.rerender(<Rows n={3} />);
    expect(keptKeys(view.container)).toEqual([null, null, null]);
    // Back to one: the one left keeps again (a surface swapped for another
    // of its call site with a cross-fade is two live for the fade only).
    view.rerender(<Rows n={1} />);
    expect(keptKeys(view.container)).toEqual(["t:test|pane-2#a.tsx#Rows#0"]);
  });

  it("a scroller swapped for another of its call site keeps once the old one is gone", () => {
    // The old instance outlives the new one's mount (a cross-fade).
    function Swap({ show }: { show: string[] }) {
      return (
        <KeptPlace scope="pane-swap">
          {show.map((id) => (
            <Scroll key={id} keep={site("a.tsx#Card#0")} data-id={id} />
          ))}
        </KeptPlace>
      );
    }
    const view = render(<Swap show={["a"]} />);
    view.rerender(<Swap show={["a", "b"]} />);
    expect(keptKeys(view.container)).toEqual([null, null]);
    view.rerender(<Swap show={["b"]} />);
    expect(keptKeys(view.container)).toEqual(["t:test|pane-swap#a.tsx#Card#0"]);
    // And again on the next swap.
    view.rerender(<Swap show={["b", "c"]} />);
    view.rerender(<Swap show={["c"]} />);
    expect(keptKeys(view.container)).toEqual(["t:test|pane-swap#a.tsx#Card#0"]);
  });

  it("carriers of one call site never hand the key back and forth (StrictMode, a third arriving as one leaves)", () => {
    function Swap({ show }: { show: string[] }) {
      return (
        <StrictMode>
          <KeptPlace scope="pane-strict">
            {show.map((id) => (
              <Scroll key={id} keep={site("a.tsx#Card#0")} data-id={id} />
            ))}
          </KeptPlace>
        </StrictMode>
      );
    }
    // Exactly two, mounted together and one after the other.
    const view = render(<Swap show={["a", "b"]} />);
    expect(keptKeys(view.container)).toEqual([null, null]);
    // One leaves in the commit a third arrives in: still two.
    view.rerender(<Swap show={["b", "c"]} />);
    expect(keptKeys(view.container)).toEqual([null, null]);
    view.rerender(<Swap show={["c"]} />);
    expect(keptKeys(view.container)).toEqual([
      "t:test|pane-strict#a.tsx#Card#0",
    ]);
    view.rerender(<Swap show={["c", "d"]} />);
    expect(keptKeys(view.container)).toEqual([null, null]);
  });

  it("a call site in a popup keeps nothing; a written name still does", () => {
    const view = render(
      <KeptPlace scope="pane-3">
        <PopupSurface>
          <Scroll keep={site("a.tsx#Picker#0")} />
          <Scroll keep="named" />
        </PopupSurface>
      </KeptPlace>,
    );
    expect(keptKeys(view.container)).toEqual([null, "t:test|pane-3#named"]);
    // Says so, for the dev loss detector.
    expect(
      view.container
        .querySelector("[data-scroller]")
        ?.getAttribute("data-scroller"),
    ).toMatch(/popup/);
  });

  it("a written name is still one scroller's: a second throws", () => {
    expect(() =>
      render(
        <KeptPlace scope="pane-1">
          <Scroll keep="list" />
          <Scroll keep="list" />
        </KeptPlace>,
      ),
    ).toThrow(/Two live scrollers keep their offset/);
  });

  it("transient, sideways, or outside a scope keeps nothing", () => {
    const view = render(
      <>
        <KeptPlace scope="pane-1">
          <Scroll keep={transient("a picker list")} />
          <Scroll axis="x" keep={site("a.tsx#A#1")} />
        </KeptPlace>
        <Scroll keep={site("a.tsx#A#2")} />
      </>,
    );
    expect(keptKeys(view.container)).toEqual([null, null]);
    expect(view.container.querySelectorAll("[data-scroll-kept]")).toHaveLength(
      0,
    );
  });

  it("a persisting follower keeps the reader's place itself: the keep stands down", () => {
    function Follower() {
      const { scrollRef, bottomSentinel } = useStickyScroll({
        persist: { key: "f-1", anchorAttr: "data-row" },
      });
      return (
        <Scroll
          keep={site("a.tsx#P#0")}
          ref={(el) => {
            scrollRef.current = el as HTMLDivElement | null;
          }}
        >
          <div>rows</div>
          {bottomSentinel}
        </Scroll>
      );
    }
    const view = render(
      <KeptPlace scope="pane-1">
        <Follower />
      </KeptPlace>,
    );
    const el = view.container.querySelector("[data-scroller]")!;
    expect(el.hasAttribute("data-scroll-follows")).toBe(true);
    expect(el.getAttribute("data-scroll-kept")).toBe("sticky:f-1");
  });

  it("a persisting follower stays kept when the scroller's keep re-attaches", () => {
    function Follower() {
      const { scrollRef, bottomSentinel } = useStickyScroll({
        persist: { key: "f-2", anchorAttr: "data-row" },
      });
      return (
        <Scroll
          keep={site("a.tsx#P#1")}
          ref={(el) => {
            scrollRef.current = el as HTMLDivElement | null;
          }}
        >
          <div>rows</div>
          {bottomSentinel}
        </Scroll>
      );
    }
    const view = render(
      <KeptPlace scope="pane-a">
        <Follower />
      </KeptPlace>,
    );
    // What the place shows changes under a live follower (a pane instance resolved
    // after mount): the keep attaches again, sees the persisting follower and
    // stands down again — without taking the follower's own mark with it.
    view.rerender(
      <KeptPlace scope="pane-b">
        <Follower />
      </KeptPlace>,
    );
    const el = view.container.querySelector("[data-scroller]")!;
    expect(el.getAttribute("data-scroll-kept")).toBe("sticky:f-2");
  });

  describe("a follower that does not persist", () => {
    // jsdom lays nothing out: give the scroller room to scroll.
    function sized(el: HTMLElement | null): void {
      if (!el) return;
      Object.defineProperty(el, "scrollHeight", {
        configurable: true,
        value: 2000,
      });
      Object.defineProperty(el, "clientHeight", {
        configurable: true,
        value: 400,
      });
    }
    let handle: { isFollowing: boolean; jumpToBottom: () => void } | null =
      null;
    function Follower() {
      const { scrollRef, bottomSentinel, isFollowing, jumpToBottom } =
        useStickyScroll();
      // Handed out after the commit: a render must not write outside itself.
      useLayoutEffect(() => {
        handle = { isFollowing, jumpToBottom };
      });
      return (
        <Scroll
          keep={site("a.tsx#F#0")}
          ref={(el) => {
            sized(el);
            scrollRef.current = el as HTMLDivElement | null;
          }}
        >
          <div>rows</div>
          {bottomSentinel}
        </Scroll>
      );
    }
    const mount = () =>
      render(
        <KeptPlace scope="pane-9">
          <Follower />
        </KeptPlace>,
      );
    const scroller = (view: ReturnType<typeof render>) =>
      view.container.querySelector<HTMLElement>("[data-scroller]")!;

    it("stays kept by the scroller's reload keep", () => {
      const el = scroller(mount());
      expect(el.hasAttribute("data-scroll-follows")).toBe(true);
      expect(el.getAttribute("data-scroll-kept")).toBe(
        "t:test|pane-9#a.tsx#F#0",
      );
    });

    it("opens at the bottom, following, with nothing saved", () => {
      const el = scroller(mount());
      expect(handle?.isFollowing).toBe(true);
      expect(el.scrollTop).toBe(2000);
    });

    it("after a reload starts parked where the reader left it", async () => {
      // Saved before the scroller last unmounted (a reload, a pane left).
      writeEntryUnchecked("kept.view", entryId("pane-9", "a.tsx#F#0"), {
        top: 700,
      });
      const el = scroller(mount());
      expect(handle?.isFollowing).toBe(false);
      // A call site's key waits out the commit before it writes (a microtask).
      await Promise.resolve();
      expect(el.scrollTop).toBe(700);
      // Content arriving keeps it there, and does not pull it to the bottom.
      el.append(document.createElement("div"));
      await Promise.resolve();
      expect(el.scrollTop).toBe(700);
      expect(handle?.isFollowing).toBe(false);
    });

    it("following again ends the restore: arriving content no longer puts the old offset back", async () => {
      writeEntryUnchecked("kept.view", entryId("pane-9", "a.tsx#F#0"), {
        top: 700,
      });
      const el = scroller(mount());
      await Promise.resolve();
      expect(el.scrollTop).toBe(700);
      act(() => handle!.jumpToBottom());
      expect(handle?.isFollowing).toBe(true);
      expect(el.scrollTop).toBe(2000);
      // The follower owns the anchoring again: off while it pins the bottom.
      expect(el.style.overflowAnchor).toBe("none");
      // A turn arriving: a restore still pending would put 700 back.
      el.prepend(document.createElement("div"));
      await Promise.resolve();
      expect(el.scrollTop).toBe(2000);
    });
  });
});
