import { useLayoutEffect, useMemo, useState } from "react";
import {
  createInViewWatcher,
  type InViewWatcher,
} from "@plugins/primitives/plugins/dom/plugins/in-view/web";
import { findScrollParent } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { usePageStylesApplied } from "@plugins/primitives/plugins/dom/plugins/page-styles/web";
import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import type { DataViewSection } from "@plugins/primitives/plugins/data-view/core";

/**
 * The fewest drawn sections a grouped surface windows its sections at. Below
 * it every section is drawn: a few dozen frames cost little, and the window's
 * stand-ins are estimates a short list need not pay for.
 */
export const SECTION_WINDOW_MIN = 40;

/** How far past the scroller's visible box a stand-in comes near (is drawn):
 *  one scroller height above and one below. */
const ENTER_MARGIN = 1;
/** How far a drawn section leaves before it stands in again: further than it
 *  came near, so a section whose drawn boxes and stand-in do not cover the
 *  same room (a collapsed section's header is sticky, so it is not observed)
 *  never flips between the two at the band's edge. */
const LEAVE_MARGIN = 1.5;

/** How long after the drawn set last changed the drawn sections are measured
 *  (a section's body lays out over a frame or two: a grid reads its column
 *  count, a window its first rows). */
const MEASURE_AFTER_MS = 300;

/** Estimates before anything was measured. */
const DEFAULT_HEADER_PX = 32;
const DEFAULT_ENTRY_PX = 40;

/** The element of a section's unit a ref callback registers. */
export type SectionWindowPart =
  /** A drawn section's first box: its spacer, at the top of its room. */
  | "top"
  /** A drawn section's header (sticky: read for its height only). */
  | "head"
  /** A drawn section's body (absent while it is collapsed). */
  | "body"
  /** A drawn section's branch box (a section with sub-sections): its whole room. */
  | "box"
  /** The stand-in drawn in place of a section and everything under it. */
  | "standIn";

type Unit = Partial<Record<SectionWindowPart, HTMLElement>>;

/** What the window knows of the room sections take — state, so a stand-in
 *  is drawn from what was measured, never read from the DOM in render. */
interface Rooms {
  /** The room each section took when it was last drawn (its whole
   *  subtree), with the shape it had then (`shapeOf`): a section whose
   *  shape changed since (collapsed, rows added) is estimated again. */
  byKey: ReadonlyMap<string, { room: number; shape: string }>;
  /** The room above a header that is not the first (the `groupGap` token). */
  gap: number | null;
  /** A header's height, by depth. */
  head: ReadonlyMap<number, number>;
  /** An open body's height, by how many entries it draws. */
  body: ReadonlyMap<number, number>;
}

const NO_ROOMS: Rooms = {
  byKey: new Map(),
  gap: null,
  head: new Map(),
  body: new Map(),
};
const NONE: ReadonlySet<string> = new Set();

export interface SectionWindow {
  /** Whether the surface windows its sections at all. */
  on: boolean;
  /**
   * Whether section `key` draws its frame. A section that does not is drawn
   * as ONE stand-in for it and every section under it.
   */
  draws(key: string): boolean;
  /** The ref callback registering one element of section `key`'s unit. */
  part(key: string, part: SectionWindowPart): (el: HTMLElement | null) => void;
  /** The stand-in's height for `section`: the room it and its drawn
   *  sub-sections take — as measured when it was last drawn, else estimated
   *  from what the drawn sections measured. */
  standInHeight(section: DataViewSection<unknown>): number;
  /** Attaches the sections' host (the stack they are laid out in). */
  attachHost(el: HTMLElement | null): void;
}

/**
 * Windows a grouped surface's SECTIONS: a section draws its frame (header,
 * body, everything a view mounts for it) only while it is near the visible
 * part of its scroller — or must stay drawn (`keep`: the selected row's
 * section, the dragged row's, and their ancestors; the one holding focus) —
 * and is otherwise one stand-in of the room it takes. So what a grouped
 * surface pays follows what is on screen, not the number of its groups (784
 * sections of a large Flashcards deck each mounted a frame, a body and a
 * window: seconds per mount).
 *
 * Nearness is an IntersectionObserver's (one per surface, rooted at the
 * scroller: a stand-in is drawn within a scroller height either way, a
 * drawn section stands in again past one and a half), never a scroll handler:
 * a drawn section is near while its spacer or its body is (its header is
 * sticky, so where it is drawn says nothing of where its section is), a
 * branch while its box is, a stand-in while it is. A new element is placed
 * synchronously after the commit it mounted in (one layout read of what was
 * just drawn), so a surface never paints stand-ins where its sections
 * belong; the observer follows from there.
 *
 * A stand-in is exactly the room its section took when it was last drawn
 * (measured as it leaves, and after the drawn set settles), else an estimate
 * from the sections drawn so far: a header per depth, a body per entry count
 * (sections of a size draw alike), interpolated between the counts seen. A
 * wrong estimate moves nothing on screen: the scroll owner keeps the
 * reader's row where it is.
 *
 * Off (`enabled` false) it draws everything and observes nothing.
 */
export function useSectionWindow({
  enabled,
  sections,
  collapsed,
  keep,
}: {
  enabled: boolean;
  /** The sections drawn, in tree order. */
  sections: readonly DataViewSection<unknown>[];
  collapsed: ReadonlySet<string> | undefined;
  /** Sections drawn wherever they are (their ancestors included). */
  keep: ReadonlySet<string>;
}): SectionWindow {
  const styled = usePageStylesApplied();
  const [near, setNear] = useState<ReadonlySet<string>>(NONE);
  const [rooms, setRooms] = useState<Rooms>(NO_ROOMS);
  const [tracker] = useState(
    () => new SectionWindowTracker({ setNear, setRooms }),
  );

  // After every commit that may have drawn or dropped a section: place what
  // was just drawn — synchronously, so the first paint already draws the
  // sections where they belong.
  const { childrenOf, shapes } = useMemo(() => {
    const childrenOf = new Map<string, DataViewSection<unknown>[]>();
    for (const s of sections) {
      const parent = s.nesting?.parentKey;
      if (parent === undefined || parent === null) continue;
      const list = childrenOf.get(parent);
      if (list) list.push(s);
      else childrenOf.set(parent, [s]);
    }
    // What a section's room depends on: whether it and each section under it
    // is collapsed, and how many rows each draws.
    const shapes = new Map<string, string>();
    const shapeOf = (section: DataViewSection<unknown>): string => {
      const key = section.key!;
      const known = shapes.get(key);
      if (known !== undefined) return known;
      const own = `${(collapsed?.has(key) ?? false) ? "c" : "o"}${section.entries.length}`;
      const kids = childrenOf.get(key);
      const shape = kids ? `${own}(${kids.map(shapeOf).join(",")})` : own;
      shapes.set(key, shape);
      return shape;
    };
    for (const s of sections) shapeOf(s);
    return { childrenOf, shapes };
  }, [sections, collapsed]);

  const keepKey = [...keep].join("\u0000");
  useLayoutEffect(() => {
    tracker.settle({
      on: enabled && styled,
      sections,
      collapsed,
      shapes,
      near,
      rooms,
    });
  }, [
    tracker,
    enabled,
    styled,
    sections,
    collapsed,
    shapes,
    near,
    rooms,
    keepKey,
  ]);
  useLayoutEffect(() => () => tracker.dispose(), [tracker]);

  const roomEstimate = (section: DataViewSection<unknown>): number => {
    const key = section.key!;
    const known = rooms.byKey.get(key);
    if (known !== undefined && known.shape === shapes.get(key))
      return known.room;
    const depth = section.nesting?.depth ?? 0;
    const gap = section === sections[0] ? 0 : (rooms.gap ?? 0);
    const head =
      rooms.head.get(depth) ?? rooms.head.get(0) ?? DEFAULT_HEADER_PX;
    const own =
      (collapsed?.has(key) ?? false)
        ? 0
        : bodyEstimate(rooms.body, section.entries.length);
    let sum = gap + head + own;
    for (const child of childrenOf.get(key) ?? []) sum += roomEstimate(child);
    return sum;
  };

  return {
    on: enabled,
    draws: (key) => !enabled || near.has(key) || keep.has(key),
    part: (key, which) => tracker.ref(key, which),
    standInHeight: roomEstimate,
    attachHost: tracker.attachHost,
  };
}

/**
 * The DOM half of the section window — the elements each section drew, what
 * the observer last said of each, the observer itself — outside React: it
 * reports only through `setNear` / `setRooms`.
 */
class SectionWindowTracker {
  private units = new Map<string, Unit>();
  private keyOf = new WeakMap<Element, string>();
  /** What the observers last said of each element (or its placement). */
  private hits = new WeakMap<Element, boolean>();
  private refs = new Map<string, (el: HTMLElement | null) => void>();
  /** Stand-ins, against the entering band. */
  private enter: InViewWatcher | null = null;
  /** Drawn boxes (and the host), against the wider leaving band. */
  private leave: InViewWatcher | null = null;
  /** The observers' root once found (`null`: the viewport). */
  private root: Element | null | undefined = undefined;
  private host: HTMLElement | null = null;
  /** The host had no box when last looked at: its next showing places
   *  everything again. */
  private hostHidden = false;
  private near: ReadonlySet<string> = NONE;
  private rooms: Rooms = NO_ROOMS;
  private sections: readonly DataViewSection<unknown>[] = [];
  private collapsed: ReadonlySet<string> | undefined = undefined;
  private shapes: ReadonlyMap<string, string> = new Map();
  private measureTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the last settle was asked, for one an observer starts. */
  private last: SettleArgs | null = null;

  constructor(
    private readonly out: {
      setNear: (near: ReadonlySet<string>) => void;
      setRooms: (rooms: Rooms) => void;
    },
  ) {}

  readonly attachHost = (el: HTMLElement | null): void => {
    // Another host may sit in another scroller: found again.
    if (el !== this.host) this.disconnect();
    this.host = el;
  };

  ref(key: string, which: SectionWindowPart): (el: HTMLElement | null) => void {
    const id = `${which}\u0000${key}`;
    let ref = this.refs.get(id);
    if (ref === undefined) {
      ref = (el) => {
        const unit = this.units.get(key) ?? {};
        const old = unit[which];
        if (old !== undefined && old !== el) {
          this.watcherOf(which)?.unobserve(old);
          this.hits.delete(old);
          delete unit[which];
        }
        if (el !== null) {
          unit[which] = el;
          this.keyOf.set(el, key);
          this.watcherOf(which)?.observe(el);
        }
        this.units.set(key, unit);
      };
      this.refs.set(id, ref);
    }
    return ref;
  }

  settle(at: SettleArgs): void {
    this.last = at;
    this.near = at.near;
    this.rooms = at.rooms;
    this.sections = at.sections;
    this.collapsed = at.collapsed;
    this.shapes = at.shapes;
    if (!at.on) {
      this.disconnect();
      return;
    }
    const host = this.host;
    if (host === null) return;
    if (this.enter === null || this.leave === null) {
      const found = findScrollParent(host);
      const root =
        found === document.scrollingElement ||
        found === document.documentElement
          ? null
          : found;
      this.root = root;
      this.enter = createInViewWatcher(this.onEntries, {
        root,
        rootMargin: `${ENTER_MARGIN * 100}% 0px`,
      });
      this.leave = createInViewWatcher(this.onEntries, {
        root,
        rootMargin: `${LEAVE_MARGIN * 100}% 0px`,
      });
      for (const unit of this.units.values())
        for (const [which, el] of Object.entries(unit))
          if (el) this.watcherOf(which as SectionWindowPart)?.observe(el);
      // The host itself: a surface mounted hidden (a tab not on screen)
      // places nothing, and is placed again the moment it is drawn.
      this.leave.observe(host);
    }
    if (!generatesBox(host)) {
      this.hostHidden = true;
      return;
    }
    if (this.hostHidden) {
      // Shown again: whatever was said while hidden (nothing intersects
      // then) or before is stale.
      this.hostHidden = false;
      for (const unit of this.units.values())
        for (const el of Object.values(unit)) if (el) this.hits.delete(el);
    }
    // Keys gone from the surface: their ref callbacks too.
    if (this.refs.size > 8 * at.sections.length + 64) {
      const live = new Set(at.sections.map((s) => s.key!));
      for (const id of this.refs.keys())
        if (!live.has(id.slice(id.indexOf("\u0000") + 1))) this.refs.delete(id);
    }
    let bands: { enter: Band; leave: Band } | null = null;
    let next: Set<string> | null = null;
    for (const [key, unit] of this.units) {
      const els = Object.entries(unit).filter(
        (e): e is [SectionWindowPart, HTMLElement] => e[1] !== undefined,
      );
      // Drawn no more (its ancestor stands in for it): forgotten.
      if (els.length === 0) {
        this.units.delete(key);
        if (this.near.has(key)) (next ??= new Set(this.near)).delete(key);
        continue;
      }
      // An element the observers have not answered for yet is placed now.
      for (const [which, el] of els) {
        if (which === "head" || this.hits.has(el)) continue;
        bands ??= {
          enter: bandOf(this.root ?? null, ENTER_MARGIN),
          leave: bandOf(this.root ?? null, LEAVE_MARGIN),
        };
        const band = which === "standIn" ? bands.enter : bands.leave;
        const r = el.getBoundingClientRect();
        this.hits.set(el, r.bottom >= band.top && r.top <= band.bottom);
      }
      const isNear = this.isNear(unit);
      const was = this.near.has(key);
      if (isNear && !was) (next ??= new Set(this.near)).add(key);
      // Placed out of the band as soon as it was drawn (its room came out
      // shorter than its stand-in's): stands in again, measured.
      if (!isNear && was && !unit.standIn && !holdsFocus(unit)) {
        this.measure([key]);
        (next ??= new Set(this.near)).delete(key);
      }
    }
    this.publish(next);
  }

  dispose(): void {
    this.disconnect();
    if (this.measureTimer !== null) clearTimeout(this.measureTimer);
    this.measureTimer = null;
  }

  private watcherOf(which: SectionWindowPart): InViewWatcher | null {
    if (which === "head") return null;
    return which === "standIn" ? this.enter : this.leave;
  }

  private disconnect(): void {
    this.enter?.disconnect();
    this.leave?.disconnect();
    this.enter = null;
    this.leave = null;
    this.root = undefined;
  }

  private publish(next: Set<string> | null): void {
    if (next === null) return;
    this.near = next;
    this.out.setNear(next);
    // Measure what is drawn once it laid out.
    if (this.measureTimer !== null) clearTimeout(this.measureTimer);
    this.measureTimer = setTimeout(() => {
      this.measureTimer = null;
      if (this.host === null || !generatesBox(this.host)) return;
      this.measure(this.units.keys());
    }, MEASURE_AFTER_MS);
  }

  private isNear(unit: Unit): boolean {
    const hit = (el: HTMLElement | undefined): boolean =>
      el !== undefined && this.hits.get(el) === true;
    if (unit.standIn) return hit(unit.standIn);
    if (unit.box) return hit(unit.box);
    return hit(unit.top) || hit(unit.body);
  }

  private readonly onEntries = (entries: IntersectionObserverEntry[]): void => {
    const host = this.host;
    if (host === null) return;
    // A hidden surface (a tab not on screen) intersects nothing: no reason
    // to let its sections go.
    if (!generatesBox(host)) {
      this.hostHidden = true;
      return;
    }
    if (this.hostHidden) {
      // Shown again: place everything as at a commit.
      if (this.last) this.settle(this.last);
      return;
    }
    const touched = new Set<string>();
    for (const e of entries) {
      if (e.target === host) continue;
      this.hits.set(e.target, e.isIntersecting);
      const key = this.keyOf.get(e.target);
      if (key !== undefined) touched.add(key);
    }
    let next: Set<string> | null = null;
    const leaving: string[] = [];
    for (const key of touched) {
      const unit = this.units.get(key);
      if (!unit) continue;
      const isNear = this.isNear(unit);
      const was = this.near.has(key);
      if (isNear && !was) (next ??= new Set(this.near)).add(key);
      if (!isNear && was) {
        // Focus stays where the reader put it: its section stays drawn.
        if (holdsFocus(unit)) continue;
        leaving.push(key);
        (next ??= new Set(this.near)).delete(key);
      }
    }
    // Measured while still drawn: the room its stand-in takes.
    if (leaving.length > 0) this.measure(leaving);
    this.publish(next);
  };

  /** Measure drawn units: their exact room, and what they teach the
   *  estimates. */
  private measure(keys: Iterable<string>): void {
    const byKey = new Map(this.sections.map((s) => [s.key!, s]));
    const was = this.rooms;
    let roomsByKey: Map<string, { room: number; shape: string }> | null = null;
    let head: Map<number, number> | null = null;
    let body: Map<number, number> | null = null;
    let gap = was.gap;
    for (const key of keys) {
      const unit = this.units.get(key);
      const section = byKey.get(key);
      const shape = this.shapes.get(key);
      if (!unit || !section || unit.standIn || shape === undefined) continue;
      const room = roomOf(unit);
      const known = was.byKey.get(key);
      if (
        room !== null &&
        (known === undefined ||
          known.shape !== shape ||
          Math.abs(known.room - room) > 0.5)
      )
        (roomsByKey ??= new Map(was.byKey)).set(key, { room, shape });
      if (!unit.top || !unit.head) continue;
      const depth = section.nesting?.depth ?? 0;
      const h = unit.head.offsetHeight;
      if (h > 0 && (head ?? was.head).get(depth) !== h)
        (head ??= new Map(was.head)).set(depth, h);
      if (section !== this.sections[0]) gap = unit.top.offsetHeight;
      if (unit.box || !unit.body || (this.collapsed?.has(key) ?? false))
        continue;
      const own = foldBox(unit.body).offsetHeight;
      const n = section.entries.length;
      if ((body ?? was.body).get(n) !== own)
        (body ??= new Map(was.body)).set(n, own);
    }
    if (roomsByKey || head || body || gap !== was.gap) {
      this.rooms = {
        byKey: roomsByKey ?? was.byKey,
        gap,
        head: head ?? was.head,
        body: body ?? was.body,
      };
      this.out.setRooms(this.rooms);
    }
  }
}

interface SettleArgs {
  on: boolean;
  sections: readonly DataViewSection<unknown>[];
  collapsed: ReadonlySet<string> | undefined;
  /** Each section's shape (`shapeOf`), what its measured room holds for. */
  shapes: ReadonlyMap<string, string>;
  near: ReadonlySet<string>;
  rooms: Rooms;
}

interface Band {
  top: number;
  bottom: number;
}

/** The scroller's visible box widened by `margin` of its height either way,
 *  in viewport coordinates. */
function bandOf(root: Element | null, margin: number): Band {
  const r =
    root === null
      ? { top: 0, bottom: window.innerHeight }
      : root.getBoundingClientRect();
  const h = r.bottom - r.top;
  return { top: r.top - h * margin, bottom: r.bottom + h * margin };
}

/** The box a body folds in (`CollapsibleContent` draws its props on the box
 *  inside the fold): the room it takes while it folds too. */
function foldBox(body: HTMLElement): HTMLElement {
  const outer = body.parentElement;
  return outer?.dataset.slot === "collapsible-content" ? outer : body;
}

/** The room a drawn unit takes: its branch box's, else from the top of its
 *  spacer to the end of its body (or of its header's place in the flow — the
 *  header is sticky, so its box may be drawn elsewhere). `null` when it
 *  cannot be read. */
function roomOf(unit: Unit): number | null {
  if (unit.box) return unit.box.getBoundingClientRect().height;
  if (!unit.top || !unit.head) return null;
  const top = unit.top.getBoundingClientRect();
  const headEnd = top.bottom + unit.head.offsetHeight;
  const end = unit.body
    ? Math.max(headEnd, foldBox(unit.body).getBoundingClientRect().bottom)
    : headEnd;
  return end - top.top;
}

/** An open body's height for `n` entries: the one measured for that count,
 *  else interpolated between the nearest counts measured, else scaled from
 *  the nearest one. */
export function bodyEstimate(
  known: ReadonlyMap<number, number>,
  n: number,
): number {
  const exact = known.get(n);
  if (exact !== undefined) return exact;
  let below: [number, number] | null = null;
  let above: [number, number] | null = null;
  for (const [count, h] of known) {
    if (count < n && (below === null || count > below[0])) below = [count, h];
    if (count > n && (above === null || count < above[0])) above = [count, h];
  }
  if (below && above)
    return (
      below[1] +
      ((above[1] - below[1]) * (n - below[0])) / (above[0] - below[0])
    );
  const nearest = below ?? above;
  if (nearest && nearest[0] > 0) return (nearest[1] * n) / nearest[0];
  return n * DEFAULT_ENTRY_PX;
}

/** Whether focus is inside one of the unit's elements. */
function holdsFocus(unit: Unit): boolean {
  const active = document.activeElement;
  if (active === null || active === document.body) return false;
  return Object.values(unit).some((el) => el?.contains(active) === true);
}
