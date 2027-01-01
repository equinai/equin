import { useMemo, useState, type ReactElement } from "react";
import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { SheetGlyphs, SheetInk } from "../../web/components/sheet-ink";
import { useSheet } from "../../web/internal/use-sheet";

/** Px per sheet unit: 8 px between two staff lines. */
const SCALE = 8 / 180;

function Engraved({
  printed,
  lines,
}: {
  printed: PrintedScore;
  lines: number;
}): ReactElement {
  const [ref, width] = useElementSize((s) => s.width);
  const request = useMemo(
    () => (width > 0 ? { width: width / SCALE, hiddenStaves: [] } : null),
    [width],
  );
  const state = useSheet(printed, request);
  return (
    <div
      ref={ref}
      data-sheet={
        state.kind === "ready" && !state.current ? "resizing" : state.kind
      }
    >
      {state.kind === "engraving" ? <Text tone="muted">Engraving…</Text> : null}
      {state.kind === "failed" ? <Text>{state.error.message}</Text> : null}
      {state.kind === "ready" ? (
        <>
          <SheetGlyphs sheet={state.sheet} />
          <Stack gap="none">
            {state.sheet.systems.slice(0, lines).map((s, i) => (
              <SheetInk key={i} system={s} scale={SCALE} />
            ))}
          </Stack>
        </>
      ) : null}
    </div>
  );
}

/**
 * The engraver on a file of your choice: its first lines, or every one. It
 * links nothing to a Score, so it needs no played order.
 */
export default function Exhibit(): ReactElement {
  const [printed, setPrinted] = useState<PrintedScore | null>(null);
  const [lines, setLines] = useState(3);
  return (
    <Stack gap="md">
      <input
        type="file"
        accept=".musicxml,.xml"
        aria-label="MusicXML file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file === undefined) return;
          void file.text().then((xml) => {
            setLines(3);
            setPrinted({
              xml,
              title: null,
              composer: null,
              transpose: 0,
              passes: [],
              staffTracks: [],
            });
          });
        }}
      />
      <label>
        <input
          type="checkbox"
          checked={lines === Infinity}
          onChange={(e) => setLines(e.target.checked ? Infinity : 3)}
        />{" "}
        Every line
      </label>
      {printed === null ? (
        <Text tone="muted">Choose a MusicXML file to engrave.</Text>
      ) : (
        <Engraved printed={printed} lines={lines} />
      )}
    </Stack>
  );
}
