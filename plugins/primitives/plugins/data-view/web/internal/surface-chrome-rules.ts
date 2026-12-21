import type { ReactNode } from "react";
import type { DataViewReserve } from "../../core";

/** What the shell knows of a surface's chrome when it checks the rules. */
export interface SurfaceChrome {
  /** A hosted toolbar (no band). */
  hosted: boolean;
  /** A sections toolbar (no band). */
  sectioned: boolean;
  /** A band floating over the view (`ToolbarArrangement.overlay`). */
  overlay: boolean;
  aside: ReactNode;
  measure: string | undefined;
  asideEnd: ReactNode;
  backdrop: string | undefined;
  reserve: DataViewReserve | undefined;
}

/**
 * The surface keys that only mean something beside a particular chrome,
 * checked once by the shell — each throws rather than being silently dropped:
 *
 * - `aside` needs a band (hosted / sections have none to place it beside);
 * - `measure` needs an in-flow band (it centres the body under it);
 * - `asideEnd` and `backdrop` need an overlay band — only a band floating over
 *   the view leaves room for a card on the right, or a canvas under every view;
 * - `reserve` moves the floating cards (the view card of a `backdrop`, the
 *   `asideEnd`) — without one of them there is nothing to move.
 */
export function assertSurfaceChrome(
  storageKey: string,
  chrome: SurfaceChrome,
): void {
  const {
    hosted,
    sectioned,
    overlay,
    aside,
    measure,
    asideEnd,
    backdrop,
    reserve,
  } = chrome;
  assertMeasureChrome(storageKey, chrome, measure !== undefined, "measure");
  if (aside !== undefined && (hosted || sectioned)) {
    throw new Error(
      `DataView(${storageKey}): \`aside\` needs a band toolbar — a hosted ` +
        "or sections toolbar has no band to place it beside.",
    );
  }
  if (asideEnd !== undefined && !overlay) {
    throw new Error(
      `DataView(${storageKey}): \`asideEnd\` needs an overlay toolbar ` +
        "arrangement — it floats as a card over the view, which only a band " +
        "floating over the view leaves room for.",
    );
  }
  if (backdrop !== undefined && !overlay) {
    throw new Error(
      `DataView(${storageKey}): \`backdrop\` needs an overlay toolbar ` +
        "arrangement — only a band floating over the view leaves the view " +
        "a canvas to stay under every other view.",
    );
  }
  if (
    reserve !== undefined &&
    backdrop === undefined &&
    asideEnd === undefined
  ) {
    throw new Error(
      `DataView(${storageKey}): \`reserve\` moves the floating cards of a ` +
        "`backdrop` or `asideEnd` surface — without either there is no card.",
    );
  }
}

/**
 * A reading column — the surface's `measure`, or a layout's
 * `viewOptions[type].measure` — needs an in-flow band: it centres the body
 * under the band. The surface's is checked by the shell; a layout's by the
 * body, which is where a `DataViewSwitcher` source's `viewOptions` arrive.
 */
export function assertMeasureChrome(
  storageKey: string,
  chrome: Pick<SurfaceChrome, "hosted" | "sectioned" | "overlay">,
  measured: boolean,
  key: "measure" | "viewOptions[type].measure",
): void {
  if (measured && (chrome.hosted || chrome.sectioned || chrome.overlay)) {
    throw new Error(
      `DataView(${storageKey}): \`${key}\` needs an in-flow band toolbar — ` +
        "it centres the body under the band, and an overlay view is the " +
        "canvas itself (a hosted or sections toolbar has no band).",
    );
  }
}
