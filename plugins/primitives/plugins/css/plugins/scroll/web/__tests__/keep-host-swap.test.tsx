import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { KeptScrollContent } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { KeepScope } from "@plugins/primitives/plugins/kept-state/web";
import type { ScrollSite } from "../../core";
import { Scroll } from "../index";

// report-1797879151-elraud: a transcript's Read listing swaps its `<Scroll
// as="pre">` (plain code) for a `<Scroll>` (the highlighted HTML) — the same
// Scroll, a new scroller element. When anything else the keep depends on
// changed in that same render (its key, or its turn on a shared call-site
// key), the keep ran again against the element React had just replaced,
// whose owner was gone: "the scroller is not owned by the scroll owner".

const site = (s: string): ScrollSite => ({ kind: "site", site: s });

function Place({ children }: { children: React.ReactNode }) {
  return (
    <KeepScope segment="t:test">
      <KeptScrollContent content="pane">{children}</KeptScrollContent>
    </KeepScope>
  );
}

afterEach(() => cleanup());

describe("a Scroll whose host element is swapped", () => {
  it("keeps under the new element when its keep changes in the same render", () => {
    const view = render(
      <Place>
        <Scroll as="pre" keep={site("a.tsx#Listing#0")} />
      </Place>,
    );
    view.rerender(
      <Place>
        <Scroll keep={site("a.tsx#Listing#1")} />
      </Place>,
    );
    const scroller = view.container.querySelector("[data-scroller]")!;
    expect(scroller.tagName).toBe("DIV");
    expect(scroller.getAttribute("data-scroll-kept")).toBe(
      "t:test|pane#a.tsx#Listing#1",
    );
  });
});
