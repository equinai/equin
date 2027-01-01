import {
  alteredLetters,
  spelledName,
  type PlacedNote,
  type StaffSpot,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { signatureName, togetherName } from "../internal/names";

/** The notes struck together, or the one alone, and the place pointed at. */
export function NotesTip({
  notes,
  focus,
  spot,
}: {
  notes: readonly PlacedNote[];
  focus: PlacedNote | null;
  spot: StaffSpot | null;
}) {
  const alone = notes.length === 1 ? notes[0]! : null;
  const name = alone
    ? spelledName(alone.note, { octave: true })
    : togetherName(notes.map((n) => n.note));
  return (
    <Stack gap="2xs">
      {name !== null && (
        <Text variant="subheading" as="div">
          {name}
        </Text>
      )}
      {alone === null ? (
        <Stack direction="row" gap="xs">
          {[...notes].reverse().map((n) => (
            <Text
              key={n.note.id}
              variant="label"
              strong={n === focus}
              tone={n === focus ? "default" : "muted"}
            >
              {spelledName(n.note, { octave: true })}
            </Text>
          ))}
        </Stack>
      ) : (
        alone.note.alter !== 0 && (
          <Text variant="caption" tone="muted" as="div">
            {alone.keyed !== 0 ? "key signature" : "accidental"}
          </Text>
        )
      )}
      {spot !== null && <SpotTip spot={spot} />}
    </Stack>
  );
}

/** What a line or a space is, and what makes it so. */
export function SpotTip({ spot }: { spot: StaffSpot }) {
  const { row, alter, reason } = spot;
  const kind = Math.abs(row) % 2 === 0 ? "line" : "space";
  const place = row >= 0 && row <= 8 ? kind : `ledger ${kind}`;
  const why =
    reason === "accidental"
      ? ", accidental in this bar"
      : alter !== 0
        ? ", key signature"
        : "";
  return (
    <Text variant="caption" tone="muted" as="div">
      <Text variant="caption">{spelledName(spot, { octave: true })}</Text>{" "}
      {place}
      {why}
    </Text>
  );
}

/** What a key signature alters, and the keys it is of. */
export function SignatureTip({ fifths }: { fifths: number }) {
  const alter = Math.sign(fifths);
  return (
    <Stack gap="2xs">
      <Text variant="subheading" as="div">
        {alteredLetters(fifths)
          .map((diatonic) =>
            spelledName({ diatonic, alter }, { octave: false }),
          )
          .join("  ")}
      </Text>
      <Text variant="caption" tone="muted" as="div">
        {signatureName(fifths)}
      </Text>
    </Stack>
  );
}
