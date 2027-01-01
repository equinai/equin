import type { SheetAidContribution } from "../slots";

/**
 * The switches once `id` is set to `on`, with what hangs on it: an aid brings
 * the one it needs, and goes with it.
 */
export function switchAid(
  aids: readonly Pick<SheetAidContribution, "id" | "needs">[],
  id: string,
  on: boolean,
): Record<string, boolean> {
  const moved: Record<string, boolean> = { [id]: on };
  const needs = aids.find((a) => a.id === id)?.needs;
  if (on && needs !== undefined)
    return { ...moved, ...switchAid(aids, needs, on) };
  if (!on)
    for (const a of aids)
      if (a.needs === id) Object.assign(moved, switchAid(aids, a.id, on));
  return moved;
}
