import {
  appExhibit,
  type Exhibit,
} from "@plugins/plugin-meta/plugins/exhibits/core";
import { buttonLoadingExhibits } from "./button-loading";
import { buttonPressedExhibits } from "./button-pressed";

// `OverlayPanel` has no region fixture here: a panel's edges are measured on
// real, opened panels (surface-parts' `css-swap.ts`).
export const uiKitExhibits: Exhibit[] = [
  // Every kind of dropdown menu, held open — the real-app half of the Menu
  // prototype's side-by-side. An app exhibit: its icons are drawn from the
  // app's sprite sheet and its menus portal into the running page.
  appExhibit({
    id: "ui-kit/menu-sheet",
    label: "Dropdown menus",
    widths: [820, 1280],
    load: () => import("./menu-sheet"),
  }),
  // A popover's panel as the scroller (owned by the scroll owner): Show
  // fewer at its end drops rows above itself. Fixture rows, no writes.
  appExhibit({
    id: "ui-kit/popover-scroller",
    label:
      "A scrolling popover whose Show fewer, pressed at the end, drops the rows above it and stays put",
    widths: [900],
    load: () => import("./popover-scroller"),
  }),
  ...buttonPressedExhibits,
  ...buttonLoadingExhibits,
];
