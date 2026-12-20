/**
 * The class of a grid cell spanning EVERY column of its `<Grid>` (`grid-column:
 * 1 / -1`): a cell that breaks the flow — the cells before it keep their row,
 * it takes the next row whole, the cells after it start the row after at the
 * first column (the row auto-flow, never `dense`, so no later cell back-fills
 * the room it left). A class, not a component: the spanning element is the
 * cell itself, and a wrapper would become the grid item (as `selfClass`).
 * The data-view gallery's opened card.
 */
export function gridFullRowClass(): string {
  return "col-span-full";
}
