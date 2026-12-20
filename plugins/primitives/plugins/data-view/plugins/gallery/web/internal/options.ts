import type { RowDetailOptions } from "@plugins/primitives/plugins/data-view/core";

/**
 * Per-view options for the gallery view, threaded through
 * `DataViewProps.viewOptions.gallery` and surfaced as the opaque
 * `DataViewRenderProps.options`.
 */
export interface GalleryViewOptions<
  TRow = unknown,
> extends RowDetailOptions<TRow> {
  /**
   * The card's shape — a closed set, never a body override, so every shape
   * still draws every affordance the surface declared (fields, item actions,
   * selection, activation):
   *
   * - `"cover"` (default) — the cover IS the card: the 16/10 frame, then the
   *   three text lines under it (`DataCard`).
   * - `"panel"` — a card with no picture, for records that have none (a site,
   *   a server, an account): a raised panel whose head is the leading field
   *   (the mark) beside the title + indicators and the subtitle, with the
   *   tokens line as a hairline-ruled footer (`PanelCard`). The schema's cover
   *   is not drawn.
   * - `"poster"` — the picture first, its words on it: the cover with the
   *   title and subtitle written over a scrim at its foot, then under it the
   *   `excerpt` (a note, a description — only when the row has one, so cards
   *   differ in height) and the tokens line. For records a person tells apart
   *   by their picture and annotates (places, trips).
   * - `"tile"` — a card with no picture whose mark IS its face: a raised
   *   tile, the leading field (a glyph, a symbol, a word in another script)
   *   drawn large and centred on top, the title and subtitle centred under
   *   it, the tokens line centred at its foot. For records a person knows by
   *   a short mark (a flashcard's glyph, an emoji, a ticker). The schema's
   *   cover is not drawn; the mark's type is the theme's `cardMark` pick.
   */
  card?: "cover" | "panel" | "poster" | "tile";
  /**
   * How the cards are laid out — a closed set, like `card`:
   *
   * - `"grid"` (default) — the responsive grid: as many columns as the
   *   theme's card minimum fits, windowed above 60 cards.
   * - `"strip"` — ONE row of small fixed-width cards (density
   *   `galleryStripCard`, `galleryStripGap`) scrolling sideways: a filmstrip
   *   under a viewer, picking which record it shows (the selected card
   *   ringed). Meant for a short set: it is never windowed.
   */
  layout?: "grid" | "strip";
  // Opening a card in place (`detail`, `detailOnActivate`, `detailExclusive`,
  // `openRowId`) is the shared `RowDetailOptions` the list takes too: an open
  // card is drawn as ONE tile across the grid's full width, in its place in
  // the flow — a one-line summary of the record (the card's own fields,
  // actions and selection) over `detail(row)` — the other cards flowing
  // around it. A card has no glyph place for a disclosure, so `detail` needs
  // `detailOnActivate` (activating the card opens it; the summary line
  // closes it). The grid layout only: a strip (one row scrolling sideways)
  // has no full width to open into, so `detail` beside it throws.
}
