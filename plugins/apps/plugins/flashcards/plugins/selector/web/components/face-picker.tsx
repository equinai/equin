import type { ReactElement, ReactNode } from "react";
import type { DeckField } from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { ToggleChip } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { pressFace, type Direction, type Side } from "./face-press";
import "./face-picker.css";

const SIDES: readonly { side: Side; label: string }[] = [
  { side: "show", label: "Show" },
  { side: "recall", label: "Recall" },
];

/**
 * The Show / Recall rows, then On the answer: the faces drawn small under a
 * revealed card's answer (besides the one it showed and the one it asked),
 * any number, none included — a field the round neither shows nor asks
 * (sitelen sitelen) stays off the card until picked here.
 */
export function FacePicker({
  faces,
  chipOf,
  show,
  recall,
  answer,
  onChange,
  onAnswerChange,
}: {
  faces: readonly DeckField[];
  /** What a face's chip shows. */
  chipOf: (face: DeckField) => ReactNode;
  show: readonly string[];
  recall: readonly string[];
  /** The faces on the answer now (`answerFacesOf`). */
  answer: ReadonlySet<string>;
  onChange: (next: Direction) => void;
  onAnswerChange: (next: string[]) => void;
}): ReactElement {
  const current = { show, recall };
  return (
    <Stack gap="sm" className="fc-faces">
      {SIDES.map(({ side, label }) => (
        <FaceRow key={side} label={label}>
          {faces.map((f) => {
            const press = pressFace(current, side, f.id);
            return (
              <ToggleChip
                key={f.id}
                variant="outline"
                active={current[side].includes(f.id)}
                disabled={press.kind === "refused"}
                tooltip={
                  press.kind === "refused"
                    ? `${f.label}: ${press.why}`
                    : f.label
                }
                aria-label={`${label} ${f.label}`}
                onClick={() => {
                  if (press.kind === "direction") onChange(press.direction);
                }}
              >
                {chipOf(f)}
              </ToggleChip>
            );
          })}
        </FaceRow>
      ))}
      <FaceRow label="On the answer">
        {faces.map((f) => {
          const on = answer.has(f.id);
          return (
            <ToggleChip
              key={f.id}
              variant="outline"
              active={on}
              tooltip={f.label}
              aria-label={`On the answer ${f.label}`}
              onClick={() =>
                onAnswerChange(
                  faces
                    .map((x) => x.id)
                    .filter((x) => (x === f.id ? !on : answer.has(x))),
                )
              }
            >
              {chipOf(f)}
            </ToggleChip>
          );
        })}
      </FaceRow>
    </Stack>
  );
}

function FaceRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): ReactElement {
  return (
    <Stack direction="row" gap="smd" align="center">
      <span className="fc-faces-label">{label}</span>
      <Cluster gap="xsm" className="fc-faces-chips">
        {children}
      </Cluster>
    </Stack>
  );
}
