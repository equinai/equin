import type { IconRef } from "@plugins/ui/plugins/icons/core";
import type { ComponentType } from "react";
import {
  defineDispatchSlot,
  defineMountSlot,
  defineRenderSlot,
} from "@plugins/primitives/plugins/slot-render/web";
import type {
  Capability,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { SongDocumentValue } from "@plugins/apps/plugins/sonata/plugins/document/web";
import { NoDisplay } from "./components/no-display";

/**
 * Whether a display can show a song. `unknown`: the song is still loading — a
 * pick of the display is kept, and no button appears for it yet.
 */
export type DisplayOffer = "yes" | "no" | "unknown";

/**
 * What a player shows: the lenses over the session's score and the strip
 * that navigates it. Owned here, by the player, because the player parts
 * render them (`PlayerDisplay`, `PlayerTransport`) for any host — the Sonata
 * app and a preview alike — and the player sits below the app shell.
 */
export const SonataPlayer = {
  // DISPLAY — single-active selector; a display *is* one component. `Extra`
  // carries the metadata the picker enumerates (collection-consumer clean —
  // never names a contributor). The dispatch key is the display id, carried in
  // the render props so the player view stays the single owner of the
  // selection. The playback cursor is NOT a prop — displays read it from the
  // session's cursor store (`useCursorSelector` / `useCursorApi().subscribe`)
  // so a per-frame advance never re-renders the dispatch site.
  Display: defineDispatchSlot<
    {
      score: Score;
      /** Playback tempo multiplier (1 = authored). Displays scale scroll speed by
       *  this so slowing down slows the scroll instead of stretching notes. */
      tempoScale: number;
      activeDisplayId: string;
    },
    string,
    {
      id: string;
      label: string;
      icon?: IconRef;
      capabilities: Capability[];
      /** The lens selected when none is chosen (exactly one; falls back to the
       *  first contribution). Collection-consumer clean — consumers pick the
       *  default-flagged display, never naming a contributor. */
      default?: boolean;
      /** Paints its ground under a host's floating chrome (`PlayerDisplay`'s
       *  `cover`), reading `useDisplayCover` to keep its content beside it.
       *  Without it the display is laid out beside the cover. */
      bleed?: boolean;
      /** What the display is drawn on, for a host choosing how its floating
       *  chrome lifts off it: absent, the player's own dark ground; `paper`, a
       *  white sheet, which a deep shadow would grey. */
      ground?: "paper";
      /** Whether the display can show `song`; absent, it shows any. A song it
       *  does not show has no button for it in the picker, and a pick of it
       *  (a link's, or one kept from the last song) shows the default lens. */
      offeredFor?: (song: SongDocumentValue) => DisplayOffer;
    }
  >({
    key: (props) => props.activeDisplayId,
    fallback: NoDisplay,
    fallbackIs: "stand-in",
    docLabel: (c) => c.label,
  }),

  // TRANSPORT — full-width horizontal strip that navigates the song (the
  // progress scrubber, …), painted by `PlayerTransport`.
  Transport: defineRenderSlot<{ component: ComponentType }>({
    docLabel: (p) => p.id,
  }),

  // EFFECT — headless per-player effects that run while the player is SHOWN:
  // mounted once per player scope while at least one `PlayerDisplay` is on
  // screen, unmounted when the last one goes (the keyboard transport). "Shown"
  // is the player's own fact, so every host that shows a player — the Sonata
  // app's player pane, a file preview — gets these, and a host showing none
  // (Sonata's library with its now-playing bar) cannot. A contributor may read
  // the session (`useSession`, the cursor hooks) and `usePlayerView()`, never
  // Sonata app state. Always-on per-session work (audio) is a
  // `SonataSession.Effect`; app-only work is the shell's `Sonata.Effect`.
  Effect: defineMountSlot({
    docLabel: (p) => p.id,
  }),
};
