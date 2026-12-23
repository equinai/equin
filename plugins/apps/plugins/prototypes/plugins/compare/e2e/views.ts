// The mock's views, derived from the mock itself: which states it draws that
// no comparison run looked at.
//
// A mock is a whole app more often than a screen: a sidebar of views (Listen,
// All songs, Inbox, Explore), a tag page, a detail. A run measures the states it
// opens — the start and the scenes the document declares — and before this,
// nothing said that a view held in the mock's own React state was never opened
// at all: the comparison read the default view and the coverage block called
// it complete.
//
// So the run explores the mock on its own content URL, in a page of its own
// (never the canvas: nothing here is the user's picks record):
//
//   1. It reads the element kinds (the coverage pass's ancestry keys) of every
//      DECLARED state: the start and each `<meta name="prototype-scene">`.
//   2. From the start, it clicks each kind of clickable element (a button, a
//      link to this document, a role that clicks, anything the mock styles
//      `cursor: pointer`) — every instance of a kind with a few, the first
//      ones of a kind with many (rows of a list) — reloading between clicks.
//   3. A click whose state draws element kinds that NO declared state draws
//      reached a state the comparison cannot open: an undeclared view (or
//      panel, menu, drawer). States reaching the same new kinds are one.
//
// What it does not do, said in its output and the docs: it explores one
// click deep, from the start only, and it sees a state only by the element
// kinds it draws — a view built entirely of kinds a declared state already
// draws (another tab of the same list) is not told apart.

import type { BrowserContext, Page } from "playwright";
import { waitForNetworkIdle } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import {
  installPageKit,
  coverageInPage,
  MAX_CHILDREN_IN_PAGE,
  type PageKit,
} from "./page-kit";

/** The run's name for the mock's state with no scene: its document's default. */
export const START_STATE = "start";

/** A kind with at most this many clickable instances has each clicked; more (a list's rows) only the first ones. */
const EVERY_INSTANCE_UP_TO = 12;
const FIRST_OF_MANY = 3;
/** The most clicks one exploration makes. */
const MAX_CLICKS = 120;
/** After a click: what the mock does in a frame or two, plus a transition. */
const AFTER_CLICK_MS = 450;

export interface DeclaredState {
  name: string;
  /** Its fragment, with its `#`; "" for the start. */
  fragment: string;
  kinds: number;
  /** A declared scene that draws exactly the start's kinds: its fragment probably restores nothing. */
  sameAsStart: boolean;
}

export interface ReachedState {
  /** Element kinds this state draws that no declared state draws. */
  newKinds: { key: string; display: string; sample: string }[];
  /** The clicks that reach it: the clicked element's words and kind. */
  via: { label: string; display: string }[];
}

export interface ViewsReport {
  declared: DeclaredState[];
  /** States one click from the start that draw kinds no declared state draws. */
  undeclared: ReachedState[];
  clicked: number;
  /** Clickable kinds found, and how many clickable elements in all. */
  clickableKinds: number;
  clickables: number;
  /** Clicks not made: the budget ran out. */
  notClicked: number;
  /** Clicks that left for another site (a link out): not followed. */
  leftPage: string[];
  /** Clicks that opened another document of the mock's own: a view no scene of this document can declare. */
  otherDocs: string[];
  /** Clickables found at the start that a reload no longer drew (a shuffled sample): not clicked. */
  vanished: number;
  /** Clickables a pointer cannot reach (another element drawn over them): not clicked, each with why. */
  blocked: string[];
}

interface Clickable {
  key: string;
  display: string;
  label: string;
  /** Its place among the clickables of the same key and label, for finding it again after a reload. */
  occurrence: number;
}

/**
 * Runs IN the page: the topmost clickable elements, in document order. With
 * a `mark`, the same walk finds that clickable again (after a reload) and
 * returns where to click it — one enumeration for both, so finding and
 * re-finding cannot disagree. A point, not a stamp on the element: a mock
 * that remounts its buttons (the Jukebox sidebar, 4×/s) drops a stamp before
 * the click lands.
 */
function clickablesInPage(arg: { mark: Clickable | null }): {
  clickables: Clickable[];
  point?: { x: number; y: number } | { blocked: string };
} {
  const kit = (window as unknown as { __pmKit: PageKit }).__pmKit;
  const ROLES = new Set([
    "button",
    "link",
    "tab",
    "menuitem",
    "menuitemradio",
    "menuitemcheckbox",
    "option",
    "switch",
    "checkbox",
    "radio",
    "treeitem",
  ]);
  const clicks = (el: Element): boolean => {
    if (el instanceof HTMLButtonElement) return !el.disabled;
    if (el instanceof HTMLAnchorElement && el.hasAttribute("href")) return true;
    if (el.tagName.toLowerCase() === "summary") return true;
    const role = el.getAttribute("role");
    if (role !== null && ROLES.has(role)) return true;
    return getComputedStyle(el).cursor === "pointer";
  };
  const out: Clickable[] = [];
  const seen = new Map<string, number>();
  const marked = new Set<Element>();
  for (const el of document.body.querySelectorAll("*")) {
    if (el instanceof SVGElement && el.tagName.toLowerCase() !== "svg")
      continue;
    if (!clicks(el) || !kit.visible(el)) continue;
    // `cursor: pointer` inherits: the clickable is the topmost one.
    let inner = false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (marked.has(p)) {
        inner = true;
        break;
      }
    }
    marked.add(el);
    if (inner) continue;
    const k = kit.kindOf(el);
    const words = (
      el.getAttribute("aria-label") ??
      el.getAttribute("title") ??
      el.textContent ??
      ""
    )
      .trim()
      .replace(/\s+/g, " ");
    const label = words.length > 32 ? `${words.slice(0, 31)}…` : words;
    const id = `${k.key}\u0000${label}`;
    const occurrence = seen.get(id) ?? 0;
    seen.set(id, occurrence + 1);
    const c = { key: k.key, display: k.display, label, occurrence };
    if (
      arg.mark &&
      c.key === arg.mark.key &&
      c.label === arg.mark.label &&
      c.occurrence === arg.mark.occurrence
    ) {
      return { clickables: [c], point: kit.pointOf(el) };
    }
    out.push(c);
  }
  return { clickables: arg.mark ? [] : out };
}

type KindRow = { key: string; display: string; sample: string };

async function kindsOf(
  page: Page,
  exclude: { sampleContent: string[]; mockOnly: string[] },
): Promise<KindRow[]> {
  await page.evaluate(installPageKit, MAX_CHILDREN_IN_PAGE);
  const res = await page.evaluate(coverageInPage, {
    root: null,
    covered: [],
    reported: [],
    hoverCovered: [],
    sampleContent: exclude.sampleContent,
    sideOnly: exclude.mockOnly,
    openSideOnly: [],
    hoverRules: false,
  });
  return res.kinds.map((k) => ({
    key: k.key,
    display: k.display,
    sample: k.sample,
  }));
}

/** Load a state of the mock and let it draw (an in-page Babel compile, fonts, a first effect). */
async function load(page: Page, url: string): Promise<void> {
  // A fragment-only change does not reload: always go through a blank page.
  await page.goto("about:blank");
  await page.goto(url, { waitUntil: "load" });
  await waitForNetworkIdle(page);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.evaluate(installPageKit, MAX_CHILDREN_IN_PAGE);
}

const docOf = (url: string): string => url.replace(/#.*$/, "");

/**
 * Explore the mock at `url` (its content URL with the run's picks, no
 * fragment) for the states a click reaches that no declared state draws.
 */
export async function exploreViews(
  context: BrowserContext,
  /** The mock's size in the comparison: a responsive mock lays out (and so draws) per size. */
  size: { w: number; h: number },
  url: string,
  scenes: readonly { name: string; fragment: string }[],
  exclude: { sampleContent: string[]; mockOnly: string[] },
): Promise<ViewsReport> {
  const page = await context.newPage();
  await page.setViewportSize({ width: size.w, height: size.h });
  // A click that opens a window (a YouTube link) is a page of its own: closed, not explored.
  context.on("page", (p) => {
    if (p !== page) void p.close();
  });
  page.on("dialog", (d) => void d.dismiss());
  try {
    const declaredKeys = new Set<string>();
    const declared: DeclaredState[] = [];
    let startKeys = new Set<string>();
    for (const s of [{ name: START_STATE, fragment: "" }, ...scenes]) {
      await load(page, url + s.fragment);
      const kinds = await kindsOf(page, exclude);
      const keys = new Set(kinds.map((k) => k.key));
      if (s.name === START_STATE) startKeys = keys;
      for (const k of keys) declaredKeys.add(k);
      declared.push({
        name: s.name,
        fragment: s.fragment,
        kinds: keys.size,
        sameAsStart:
          s.name !== START_STATE &&
          keys.size === startKeys.size &&
          [...keys].every((k) => startKeys.has(k)),
      });
    }

    await load(page, url);
    const { clickables: all } = await page.evaluate(clickablesInPage, {
      mark: null,
    });
    const byKind = new Map<string, Clickable[]>();
    for (const c of all) byKind.set(c.key, [...(byKind.get(c.key) ?? []), c]);
    const plan: Clickable[] = [];
    for (const group of byKind.values()) {
      plan.push(
        ...(group.length <= EVERY_INSTANCE_UP_TO
          ? group
          : group.slice(0, FIRST_OF_MANY)),
      );
    }
    const toClick = plan.slice(0, MAX_CLICKS);

    const reached = new Map<string, ReachedState>();
    const leftPage: string[] = [];
    const otherDocs: string[] = [];
    let vanished = 0;
    const blocked: string[] = [];
    let clicked = 0;
    for (const target of toClick) {
      await load(page, url);
      const found = await page.evaluate(clickablesInPage, { mark: target });
      if (!found.point) {
        vanished++;
        continue;
      }
      if ("blocked" in found.point) {
        blocked.push(
          `"${target.label}" (${target.display}): ${found.point.blocked}`,
        );
        continue;
      }
      // A real click — pointer and mouse events before the click — so a
      // menu or popover opening on pointerdown opens.
      await page.mouse.click(found.point.x, found.point.y);
      // The pointer off the page, as for every capture: what a hover reveals
      // where the click left it (a row's actions) is not a state of its own.
      await page.mouse.move(0, 0);
      clicked++;
      // No flaw: a mock has no ready signal to wait on. Its own requests, then
      // a transition's worth of time.
      await waitForNetworkIdle(page);
      await page.waitForTimeout(AFTER_CLICK_MS);
      if (docOf(page.url()) !== docOf(url)) {
        const to = page.url();
        // A page of the mock's own folder is a view of it; anything else is a link out.
        (new URL(to).origin === new URL(url).origin
          ? otherDocs
          : leftPage
        ).push(`"${target.label}" (${target.display}) → ${to}`);
        continue;
      }
      const fresh = (await kindsOf(page, exclude)).filter(
        (k) => !declaredKeys.has(k.key),
      );
      if (fresh.length === 0) continue;
      const id = fresh
        .map((k) => k.key)
        .sort()
        .join("\n");
      const state = reached.get(id) ?? { newKinds: fresh, via: [] };
      state.via.push({ label: target.label, display: target.display });
      reached.set(id, state);
    }
    return {
      declared,
      undeclared: mergeStates([...reached.values()]),
      clicked,
      clickableKinds: byKind.size,
      clickables: all.length,
      notClicked: plan.length - toClick.length,
      leftPage,
      otherDocs,
      vanished,
      blocked,
    };
  } finally {
    await page.close();
  }
}

/**
 * States reaching mostly the same new kinds are one state: two tag pages
 * whose headers differ by one kind, a row's play button and the row itself.
 * Merged when they share at least half of the smaller one's new kinds.
 */
export function mergeStates(states: readonly ReachedState[]): ReachedState[] {
  const out: ReachedState[] = [];
  for (const s of [...states].sort(
    (a, b) => b.newKinds.length - a.newKinds.length,
  )) {
    const keys = new Set(s.newKinds.map((k) => k.key));
    const into = out.find((o) => {
      const shared = o.newKinds.filter((k) => keys.has(k.key)).length;
      return shared * 2 >= Math.min(keys.size, o.newKinds.length);
    });
    if (!into) {
      out.push({ newKinds: [...s.newKinds], via: [...s.via] });
      continue;
    }
    for (const k of s.newKinds) {
      if (!into.newKinds.some((x) => x.key === k.key)) into.newKinds.push(k);
    }
    into.via.push(...s.via);
  }
  return out;
}

/** The transcript's views block. */
export function viewsText(v: ViewsReport): string {
  const out: string[] = [];
  out.push(
    `views: ${v.declared.length} declared state(s) (start + ${v.declared.length - 1} scene(s)); ` +
      `${v.undeclared.length} more reached in one click from the start that no declared state draws`,
  );
  for (const d of v.declared) {
    out.push(
      `  declared ${d.name.padEnd(18)} ${d.fragment || "(no fragment)"} — ${d.kinds} element kinds${
        d.sameAsStart
          ? " — draws exactly the start's kinds: does the page read this fragment at load?"
          : ""
      }`,
    );
  }
  v.undeclared.forEach((s, i) => {
    const via = s.via
      .slice(0, 4)
      .map((c) => `"${c.label || "(no words)"}"`)
      .join(", ");
    out.push(
      `  NOT DECLARED ${i + 1}: click ${via}${s.via.length > 4 ? ` (+${s.via.length - 4})` : ""} → ${s.newKinds.length} element kind(s) no declared state draws:`,
    );
    for (const k of s.newKinds.slice(0, 6)) {
      out.push(`      ${k.display}${k.sample ? `  "${k.sample}"` : ""}`);
    }
    if (s.newKinds.length > 6)
      out.push(`      … ${s.newKinds.length - 6} more`);
  });
  if (v.undeclared.length > 0) {
    out.push(
      `  → declare each as a scene in the mock (<meta name="prototype-scene" content="#…" data-name="…">, its fragment read at load — prototypes/CLAUDE.md § Scenes); the run then measures it`,
    );
  }
  out.push(
    `  explored: ${v.clicked} click(s) over ${v.clickableKinds} clickable kind(s) (${v.clickables} clickable elements), one click deep from the start only${
      v.notClicked > 0
        ? `; ${v.notClicked} not clicked (budget ${MAX_CLICKS})`
        : ""
    }${v.vanished > 0 ? `; ${v.vanished} gone after a reload, not clicked` : ""}`,
  );
  for (const b of v.blocked) out.push(`  NOT CLICKED, unreachable: ${b}`);
  for (const l of v.leftPage) out.push(`  a link out, not followed: ${l}`);
  for (const l of v.otherDocs) {
    out.push(`  NOT MEASURED, another document of the mock: ${l}`);
  }
  return out.join("\n");
}
