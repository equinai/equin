import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import type { SheetAidContribution } from "../slots";
import type { SheetPointer, SheetReading } from "../sheet-reading";

/**
 * What the aids in force make of a place: the first that answers, in order, and
 * the next one with it when it stands `beside` the notes.
 */
export function readAids(
  aids: readonly Pick<SheetAidContribution, "id" | "read">[],
  place: Pick<SheetPointer, "line" | "x" | "y">,
): SheetReading | null {
  const isOn = (id: string) => aids.some((a) => a.id === id);
  let said: SheetReading | null = null;
  for (const aid of aids) {
    const reading: SheetReading | null =
      aid.read?.({ ...place, isOn, explained: said !== null }) ?? null;
    if (reading === null) continue;
    said = said === null ? reading : both(said, reading, place.line.index);
    if (!reading.beside) break;
  }
  return said;
}

/** The sign's reading and that of the notes by it, on line `own`, as one. */
function both(
  sign: SheetReading,
  notes: SheetReading,
  own: number,
): SheetReading {
  return {
    ...notes,
    ...sign,
    id: JSON.stringify([sign.id, notes.id]),
    under: (line) => (
      <>
        {line.index === own && sign.under?.(line)}
        {notes.under?.(line)}
      </>
    ),
    tip:
      sign.tip && notes.tip
        ? {
            ...sign.tip,
            content: (
              <Stack gap="xs">
                {sign.tip.content}
                {notes.tip.content}
              </Stack>
            ),
          }
        : (sign.tip ?? notes.tip),
  };
}
