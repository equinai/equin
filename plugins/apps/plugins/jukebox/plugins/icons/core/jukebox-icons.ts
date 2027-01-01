import { defineIconFamily } from "@plugins/ui/plugins/icons/core";

/*
 * Drawing grammar, from the app's mockup (`proto-1792801597-cohp0r`): 24×24
 * grid, 2 stroke, round caps and joins, live area 3–21 (a few of the mockup's
 * widest run past it: skip, info). What sounds is solid (a note's head, play,
 * pause, skip); everything else is a line, with a solid mark where a detail
 * needs one. The tag, the magnifier and the sidebar
 * panel are the mockup's own drawings. Its other icons are text symbols (♪ ♫ ⌂
 * ◔ ⊘ ◷ ✦ ↻ ↗ ⤨ ↺ ⏮ ⏭ ∞ ≡ ▦ ⤴ ＋ ⧉ ⟲ ›): each glyph marked "Mock" keeps that
 * symbol's shape. Two it draws differently on purpose: the Inbox (⇣ there, a
 * tray here) and an artist (◉ there, a person here). The mockup has no symbol
 * for the rest, which are in the same hand.
 */

/** What a solid part carries over the family's stroke paint. */
const SOLID = 'fill="currentColor" stroke="none"';

const RING = '<circle cx="12" cy="12" r="8.5"/>';
/** The mock's ◔ ⊘ ◷, smaller than its other symbols. */
const SMALL_RING = '<circle cx="12" cy="12" r="6.5"/>';
/** An open loop, its head at the top: clockwise (↻), and back (↺). */
const LOOP_CW =
  '<path d="M18.8 10.2A7.5 7.5 0 1 1 12.5 5.8"/><path d="M9.5 2.3 13 5.8 9.5 9.3"/>';
const LOOP_CCW =
  '<path d="M5.2 10.2A7.5 7.5 0 1 0 11.5 5.8"/><path d="M14.5 2.3 11 5.8l3.5 3.5"/>';
const LENS = '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>';
/** Three plain bars: a queue, a list. */
const BARS = '<path stroke-width="2.6" d="M5.5 6.8h13M5.5 12h13M5.5 17.2h13"/>';
const PANEL = '<rect x="3" y="3" width="18" height="18" rx="2"/>';

const EYE =
  '<path d="M2.8 12S6 5.5 12 5.5 21.2 12 21.2 12 18 18.5 12 18.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="3"/>';

/** Three (or so) solid dots, for the More buttons. */
function dots(at: readonly (readonly [number, number])[], r: number): string {
  return at
    .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="${r}" ${SOLID}/>`)
    .join("");
}

/**
 * The Jukebox app's icon family.
 *
 * `symbols` restyles the Material names the app writes, and the ones of the
 * shared chrome it opens (the sidebar toggle, the search field, a list's
 * toolbar and its panels, the tag picker), so in a scope whose `iconFamily` is `jukebox` (the Jukebox
 * theme) `symbol("library-music")` draws `notes` here. A name it does not map
 * falls back to Lucide, the nearest line family; one Lucide has no drawing for
 * falls back to Material.
 */
export const jukeboxIcons = defineIconFamily({
  id: "jukebox",
  label: "Jukebox",
  coverage: "fallback",
  fallback: "lucide",
  stroke: 2,
  glyphs: {
    /* ── music ───────────────────────────────────────────────────────── */
    // Mock ♪: the app's mark, a song without a picture.
    note: {
      body: `<ellipse cx="9" cy="17.5" rx="3.6" ry="3" ${SOLID}/><path d="M11.6 17.5V4c.4 3.4 5.9 3.6 5.9 8.5"/>`,
    },
    // Mock ♫: every song.
    notes: {
      body: `<ellipse cx="5.8" cy="19" rx="3.3" ry="2.8" ${SOLID}/><ellipse cx="17.6" cy="17" rx="3.3" ry="2.8" ${SOLID}/><path d="M8.1 19V5.2l11.8-2.4V17M8.1 8.9l11.8-2.4"/>`,
    },
    play: {
      body: `<path d="M6.5 6.4v11.2a1 1 0 0 0 1.46.89l11-5.6a1 1 0 0 0 0-1.78l-11-5.6a1 1 0 0 0-1.46.89z" ${SOLID}/>`,
    },
    pause: {
      body: `<rect x="6" y="4.5" width="4.2" height="15" rx="1.2" ${SOLID}/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" ${SOLID}/>`,
    },
    // Mock ⏭ ⏮.
    next: {
      body: `<path d="M2.5 6 11 12l-8.5 6zM11 6l8.5 6-8.5 6z" ${SOLID}/><path d="M19.8 6h2.7v12h-2.7z" ${SOLID}/>`,
    },
    previous: {
      body: `<path d="M21.5 6 13 12l8.5 6zM13 6l-8.5 6 8.5 6z" ${SOLID}/><path d="M1.5 6h2.7v12H1.5z" ${SOLID}/>`,
    },
    // The song playing now.
    equalizer: { body: '<path d="M5 10v4M9.7 5v14M14.3 8.5v7M19 10.5v3"/>' },
    // Mock ⤨.
    shuffle: {
      body: '<path d="M5 5l14 14M19 12.5V19h-6.5M5 19 19 5M12.5 5H19v6.5"/>',
    },
    // Mock ∞: YouTube's autoplay. One open line, so it never fills.
    infinity: {
      body: '<path d="M11.5 11.3C10 9.3 8.7 8 7 8a4 4 0 0 0 0 8c4 0 6-8 10-8a4 4 0 0 1 0 8c-1.7 0-3-1.3-4.5-3.3"/>',
    },
    // Mock ≡.
    queue: { body: BARS },
    // Mock ⤴: next in the queue.
    "queue-next": {
      body: '<path d="M6 20c5 0 8-2.5 8-8V4M9 9l5-5 5 5"/>',
    },

    /* ── places ──────────────────────────────────────────────────────── */
    // Mock ⌂.
    home: { body: '<path d="M12 5l-5 5.5V19h10v-8.5z"/>' },
    inbox: {
      body: '<path d="M6.3 5.3 3.5 13v5a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5l-2.8-7.7A2 2 0 0 0 15.8 4H8.2a2 2 0 0 0-1.9 1.3z"/><path d="M3.5 13h5l1.5 2.8h4l1.5-2.8h5"/>',
    },
    // Mock ◔: Explore, the library as numbers.
    pie: {
      body: `${SMALL_RING}<path d="M12 12V5.5a6.5 6.5 0 0 1 6.5 6.5z" ${SOLID}/>`,
    },
    // Mock `.tico`, drawn on a 16-unit grid there.
    tag: {
      body: `<path d="M3.75 5.25v6.15L13.35 21 21 13.35 11.4 3.75H5.25a1.5 1.5 0 0 0-1.5 1.5z"/><circle cx="8.25" cy="8.25" r="1.5" ${SOLID}/>`,
    },
    artist: {
      body: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.2c.7-3.9 3.7-5.7 7.5-5.7s6.8 1.8 7.5 5.7"/>',
    },
    compass: {
      body: `${RING}<path d="M16 8l-2.3 5.7L8 16l2.3-5.7z" ${SOLID}/>`,
    },
    devices: {
      body: '<path d="M10.5 17H3M4.5 17V7a2 2 0 0 1 2-2H18"/><rect x="14" y="9" width="7" height="11" rx="1.5"/>',
    },

    /* ── views ───────────────────────────────────────────────────────── */
    // Mock ✦: forgotten gems.
    gem: {
      body: `<path d="M12 2.8c1.2 4.6 4.6 8 9.2 9.2-4.6 1.2-8 4.6-9.2 9.2-1.2-4.6-4.6-8-9.2-9.2 4.6-1.2 8-4.6 9.2-9.2z" ${SOLID}/>`,
    },
    // Mock ◷: this month, years ago.
    month: { body: `${SMALL_RING}<path d="M12 5.5V12h6.5"/>` },
    // Mock ↻: the last saves.
    recent: { body: LOOP_CW },
    // Mock ↺ ⟲: play old ones again, a past search, another video.
    again: { body: LOOP_CCW },
    trending: {
      body: '<path d="M3.5 17.5l6-6 4 4L20.5 8"/><path d="M15 7.5h5.5V13"/>',
    },
    hourglass: {
      body: `<path d="M6 3.5h12M6 20.5h12M7.5 3.5v2.8c0 2.7 4.5 3.4 4.5 5.7s-4.5 3-4.5 5.7v2.8M16.5 3.5v2.8c0 2.7-4.5 3.4-4.5 5.7s4.5 3 4.5 5.7v2.8"/><path d="M8.5 20c.3-2 2-2.8 3.5-3.8 1.5 1 3.2 1.8 3.5 3.8z" ${SOLID}/>`,
    },
    dice: {
      body: `<rect x="3.75" y="3.75" width="16.5" height="16.5" rx="3"/>${dots(
        [
          [8.5, 8.5],
          [15.5, 8.5],
          [12, 12],
          [8.5, 15.5],
          [15.5, 15.5],
        ],
        1.4,
      )}`,
    },

    /* ── links ───────────────────────────────────────────────────────── */
    link: {
      body: '<path d="M10 7.5H7.5a4.5 4.5 0 0 0 0 9H10M14 7.5h2.5a4.5 4.5 0 0 1 0 9H14M8.5 12h7"/>',
    },
    "link-add": {
      body: '<path d="M10 5.5H7.5a4.5 4.5 0 0 0 0 9H10M14 5.5h2.5a4.5 4.5 0 0 1 4.3 3.2M8.5 10h6.5M17.5 13v7M14 16.5h7"/>',
    },
    // Mock ⊘: broken links.
    broken: { body: `${SMALL_RING}<path d="M7.6 16.4l8.8-8.8"/>` },
    // Mock ⧉.
    copy: {
      body: '<rect x="3.5" y="3.5" width="11.5" height="11.5" rx="1.5"/><rect x="9" y="9" width="11.5" height="11.5" rx="1.5"/>',
    },

    /* ── finding ─────────────────────────────────────────────────────── */
    // Mock `SEARCH_ICON`.
    search: { body: LENS },
    // A search for what plays.
    "find-video": {
      body: `${LENS}<path d="M9.3 8.3v5.4a.6.6 0 0 0 .9.52l4.5-2.7a.6.6 0 0 0 0-1.04l-4.5-2.7a.6.6 0 0 0-.9.52z" ${SOLID}/>`,
    },
    info: {
      body: `<circle cx="12" cy="12" r="10"/><path d="M12 11v5.5"/><circle cx="12" cy="7.4" r="1.25" ${SOLID}/>`,
    },

    /* ── shared chrome ───────────────────────────────────────────────── */
    // Mock `SIDE_ICON`.
    panel: { body: `${PANEL}<path d="M9 3v18"/>` },
    // Mock ☰.
    list: { body: BARS },
    // Mock ▦.
    grid: {
      body: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M9.33 4v16M14.67 4v16M4 9.33h16M4 14.67h16"/>',
    },
    // A list's Group by.
    layers: {
      body: '<path d="M12 3.5 3.5 8l8.5 4.5L20.5 8z"/><path d="M3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"/>',
    },
    // Mock ↗: YouTube, and what is not on it.
    external: { body: '<path d="M5.5 18.5l13-13M8.5 5.5h10v10"/>' },
    filter: { body: '<path d="M4 6.5h16M7 12h10M10 17.5h4"/>' },
    sliders: {
      body: '<path d="M4 7.5h8M17 7.5h3M4 16.5h3M12 16.5h8"/><circle cx="14.5" cy="7.5" r="2.5"/><circle cx="9.5" cy="16.5" r="2.5"/>',
    },
    sort: {
      body: '<path d="M8 19V5M4.5 8.5 8 5l3.5 3.5M16 5v14M12.5 15.5 16 19l3.5-3.5"/>',
    },
    plus: { body: '<path d="M12 5v14M5 12h14"/>' },
    minus: { body: '<path d="M5 12h14"/>' },
    check: { body: '<path d="M5 12.5l4.5 4.5L19 7.5"/>' },
    close: { body: '<path d="M6 6l12 12M18 6 6 18"/>' },
    // Mock ›: small, in the middle of its box.
    "chevron-down": { body: '<path d="M8.5 10.2l3.5 3.6 3.5-3.6"/>' },
    "chevron-up": { body: '<path d="M8.5 13.8l3.5-3.6 3.5 3.6"/>' },
    "chevron-left": { body: '<path d="M13.8 8.5 10.2 12l3.6 3.5"/>' },
    "chevron-right": { body: '<path d="M10.2 8.5l3.6 3.5-3.6 3.5"/>' },
    "arrow-up": { body: '<path d="M12 19V5M6 11l6-6 6 6"/>' },
    "arrow-down": { body: '<path d="M12 5v14M6 13l6 6 6-6"/>' },
    "arrow-left": { body: '<path d="M19 12H5M11 6l-6 6 6 6"/>' },
    "fold-all": { body: '<path d="M7 4l5 5 5-5M7 20l5-5 5 5"/>' },
    "unfold-all": { body: '<path d="M7 9l5-5 5 5M7 15l5 5 5-5"/>' },
    "more-across": {
      body: dots(
        [
          [5, 12],
          [12, 12],
          [19, 12],
        ],
        1.7,
      ),
    },
    "more-down": {
      body: dots(
        [
          [12, 5],
          [12, 12],
          [12, 19],
        ],
        1.7,
      ),
    },
    pencil: {
      body: '<path d="M4 20l1-4.5L15.8 4.7a1.7 1.7 0 0 1 2.4 0l1.1 1.1a1.7 1.7 0 0 1 0 2.4L8.5 19z"/><path d="M13.5 7l3.5 3.5"/>',
    },
    trash: {
      body: '<path d="M4 6.5h16M9 6.5v-2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 6.5l.8 12.1a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9L18 6.5"/>',
    },
    /* ── a list's panels: field kinds, order, visibility ─────────────── */
    text: { body: '<path d="M5 7V5h14v2M12 5v14M9.5 19h5"/>' },
    number: {
      body: '<path d="M9.5 4l-2 16M16.5 4l-2 16M4.5 9h15.5M4 15h15.5"/>',
    },
    switch: {
      body: `<rect x="3" y="6.5" width="18" height="11" rx="5.5"/><circle cx="15.5" cy="12" r="2.5" ${SOLID}/>`,
    },
    calendar: {
      body: '<rect x="4" y="5" width="16" height="15.5" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
    },
    stopwatch: {
      body: '<circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5M9.5 3h5"/>',
    },
    nested: {
      body: '<rect x="3.5" y="9.25" width="5.5" height="5.5" rx="1.2"/><rect x="15" y="3.5" width="5.5" height="5.5" rx="1.2"/><rect x="15" y="15" width="5.5" height="5.5" rx="1.2"/><path d="M9 12h3M15 6.25h-3v11.5h3"/>',
    },
    grip: {
      body: dots(
        [
          [9, 6],
          [15, 6],
          [9, 12],
          [15, 12],
          [9, 18],
          [15, 18],
        ],
        1.5,
      ),
    },
    pin: {
      body: '<path d="M8.5 3.5h7M9.5 3.5v6L7 12.5V14h10v-1.5l-2.5-3v-6M12 14v6.5"/>',
      // Pinned: the head filled, which the derived form misses (an open path).
      // Drawn by a theme that fills its active icons; the Jukebox's does not.
      active:
        '<path d="M8.5 3.5h7M12 14v6.5"/><path fill="currentColor" d="M9.5 3.5v6L7 12.5V14h10v-1.5l-2.5-3v-6z"/>',
    },
    "bookmark-add": {
      body: '<path d="M6 20.5v-15a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15l-6-4z"/><path d="M12 7v5.5M9.25 9.75h5.5"/>',
    },
    move: {
      body: '<path d="M12 3.5v17M3.5 12h17M9.5 6 12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5M6 9.5 3.5 12 6 14.5M18 9.5l2.5 2.5-2.5 2.5"/>',
    },
    eye: { body: EYE },
    "eye-off": { body: `${EYE}<path d="M4 4l16 16"/>` },

    /* ── the tag picker ──────────────────────────────────────────────── */
    "nest-out": {
      body: '<path d="M19 4.5V12a3 3 0 0 1-3 3H5M9.5 10.5 5 15l4.5 4.5"/>',
    },
    face: {
      body: `${RING}<path d="M8.5 14c1.7 2.7 5.3 2.7 7 0"/>${dots(
        [
          [9, 9.5],
          [15, 9.5],
        ],
        1.25,
      )}`,
    },
  },
  symbols: {
    // The app's own icons.
    "music-note": "note",
    "library-music": "notes",
    "play-arrow": "play",
    pause: "pause",
    "skip-next": "next",
    "skip-previous": "previous",
    "graphic-eq": "equalizer",
    shuffle: "shuffle",
    "all-inclusive": "infinity",
    "queue-music": "queue",
    "playlist-play": "queue-next",
    "playlist-add": "plus",
    home: "home",
    inbox: "inbox",
    insights: "pie",
    sell: "tag",
    label: "tag",
    person: "artist",
    explore: "compass",
    devices: "devices",
    "auto-awesome": "gem",
    schedule: "month",
    history: "again",
    update: "recent",
    replay: "again",
    refresh: "again",
    "trending-up": "trending",
    "hourglass-bottom": "hourglass",
    casino: "dice",
    link: "link",
    "add-link": "link-add",
    "link-off": "broken",
    "content-copy": "copy",
    "travel-explore": "find-video",
    info: "info",
    "format-list-bulleted": "list",
    add: "plus",
    check: "check",
    close: "close",
    "expand-more": "chevron-down",
    "expand-less": "chevron-up",
    // The app shell, a list's toolbar, the tag picker, menus.
    search: "search",
    "left-panel-close": "panel",
    "left-panel-open": "panel",
    "view-list": "list",
    "grid-view": "grid",
    apps: "grid",
    stacks: "layers",
    "open-in-new": "external",
    "north-east": "external",
    "filter-list": "filter",
    tune: "sliders",
    "swap-vert": "sort",
    remove: "minus",
    "keyboard-arrow-down": "chevron-down",
    "keyboard-arrow-up": "chevron-up",
    "chevron-left": "chevron-left",
    "chevron-right": "chevron-right",
    "arrow-upward": "arrow-up",
    "arrow-downward": "arrow-down",
    "arrow-back": "arrow-left",
    "unfold-less": "fold-all",
    "unfold-more": "unfold-all",
    "more-horiz": "more-across",
    "more-vert": "more-down",
    edit: "pencil",
    delete: "trash",
    "text-fields": "text",
    numbers: "number",
    "toggle-on": "switch",
    "calendar-today": "calendar",
    timer: "stopwatch",
    "account-tree": "nested",
    "drag-indicator": "grip",
    keep: "pin",
    "push-pin": "pin",
    "bookmark-add": "bookmark-add",
    "open-with": "move",
    visibility: "eye",
    "visibility-off": "eye-off",
    block: "broken",
    "subdirectory-arrow-left": "nest-out",
    "add-reaction": "face",
  },
});

/** A glyph name of {@link jukeboxIcons}. */
export type JukeboxGlyph = keyof typeof jukeboxIcons.glyphs;
