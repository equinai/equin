import { useEffect, useMemo, type RefObject } from "react";
import { useCursorSelector } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { useTrackColorMap } from "@plugins/apps/plugins/sonata/plugins/track-mixer/web";
import type { SheetLine } from "../sheet-line";
import { sounds } from "../internal/moments";

/**
 * Colours the notes of `line` while they sound, each in its track's colour. The
 * line's markup is not React's, so it writes to the elements under `host`.
 */
export function NoteLights({
  line,
  host,
}: {
  line: SheetLine;
  host: RefObject<HTMLElement | null>;
}) {
  const { moments, index, printed, system } = line;
  const colors = useTrackColorMap();
  const strikes = useMemo(
    () =>
      moments.filter((m) => m.line === index).flatMap((m) => [...m.strikes]),
    [moments, index],
  );
  // One string, so that the same notes re-render nothing.
  const lit = useCursorSelector(
    (beat, position) =>
      position.rest > 0
        ? ""
        : strikes
            .filter((s) => sounds(s, beat))
            .map((s) => `${s.note.staff} ${s.note.id}`)
            .join("\n"),
    [strikes],
  );
  useEffect(() => {
    const el = host.current;
    if (el === null || lit === "" || colors.kind !== "settled") return;
    const notes = lit.split("\n").flatMap((entry) => {
      const [staff, id] = entry.split(" ") as [string, string];
      const note = el.querySelector<SVGElement>(`#${CSS.escape(id)}`);
      const track = printed.staffTracks[Number(staff) - 1];
      const color = track === undefined ? undefined : colors.value.get(track);
      return note === null || color === undefined ? [] : [{ note, color }];
    });
    for (const { note, color } of notes) {
      note.style.color = color;
      note.style.fill = color;
    }
    return () => {
      for (const { note } of notes) {
        note.style.removeProperty("color");
        note.style.removeProperty("fill");
      }
    };
  }, [host, lit, colors, printed, system]);
  return null;
}
