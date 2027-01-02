import { SIGNS } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import {
  groupBy,
  type LaidSign,
  type RollSign,
  type RollSpace,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  slurSpans,
  type AxisScore,
  type Note,
  type Score,
  type SlurSpan,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { slurArc, type Bar } from "./arc";
import { arcDistances, surrounds } from "./distances";

export const hasSlurs = (score: Score): boolean =>
  score.notes.some((n) => n.signs?.slurs !== undefined);

const isSecond = (n: Note): boolean => n.signs?.secondVoice === true;
/**
 * Notes of one melody: of one track, and the same voice of it. A voice is the
 * second only in the bars that have another, so its name goes first.
 */
const voiceOf = (n: Note): string =>
  `${n.track}:${n.voice ?? (isSecond(n) ? "second" : "first")}`;

/** A slur and the notes it was written between, which a loop may have cut off. */
interface Slur {
  readonly span: SlurSpan;
  readonly first: Note;
  readonly last: Note;
}

/** Every slur of the axis with both its notes shown, by the score shown. */
export function slurSigns(
  shown: Score,
  axis: Pick<AxisScore, "score" | "timeline">,
): RollSign[] {
  const spans = slurSpans(axis);
  if (spans.length === 0) return [];
  const notes = new Set(shown.notes);
  const tracks = new Set(shown.notes.map((n) => n.track));
  // A loop copy that has lost an end is known by the song's own pass of it, which
  // comes first.
  const written = new Map<string, Pick<Slur, "first" | "last">>();
  const slurs = spans.flatMap((span): Slur[] => {
    const { from, to, id } = span;
    const own = written.get(id);
    const first = from ?? own?.first ?? to;
    const last = to ?? own?.last ?? from;
    if (!first || !last) return [];
    if (!own) written.set(id, { first, last });
    const gone = (n: Note | null, end: Note) =>
      n === null ? !tracks.has(end.track) : !notes.has(n);
    return gone(from, first) || gone(to, last) ? [] : [{ span, first, last }];
  });

  // How far out, among the arcs on the same side of the same hand.
  const sides = groupBy(
    slurs,
    ({ first }) => `${first.track}:${isSecond(first)}`,
  );
  const distance = new Map<Slur, number>();
  const long = new Set<Slur>();
  for (const side of sides.values()) {
    const all = side.map((s) => s.span);
    arcDistances(all).forEach((d, i) => distance.set(side[i]!, d));
    for (const s of side)
      if (all.some((inner) => surrounds(s.span, inner))) long.add(s);
  }
  const voices = groupBy(shown.notes, voiceOf);

  return slurs.map((slur, i): RollSign => {
    const { span } = slur;
    return {
      id: `${i}`,
      from: span.start,
      to: span.end,
      layer: "under",
      lay: (space) =>
        laySlur(space, slur, {
          distance: distance.get(slur)!,
          long: long.has(slur),
          voices,
        }),
    };
  });
}

const EPS = 1e-6;
/** The beat a note is written on: a rolled chord is struck over several. */
const writtenBeat = (n: Note): number => n.start - (n.offBeat ?? 0);

function laySlur(
  space: RollSpace,
  { span, first, last }: Slur,
  {
    distance,
    long,
    voices,
  }: {
    distance: number;
    long: boolean;
    voices: ReadonlyMap<string, readonly Note[]>;
  },
): LaidSign | null {
  const second = isSecond(first);
  const voice = voices.get(voiceOf(first)) ?? [];
  // On a chord it hangs from the outermost note on its side.
  const bar = (n: Note | null): Bar | null => {
    if (n === null) return null;
    const bars = (voices.get(voiceOf(n)) ?? [])
      .filter(
        (m) => Math.abs(writtenBeat(m) - writtenBeat(n)) < EPS && !m.restrike,
      )
      .flatMap((m) => space.noteToRect(m) ?? [])
      .sort((a, b) => (second ? a.x - b.x : b.x + b.w - (a.x + a.w)));
    return bars[0] ?? null;
  };
  // From one voice to another it joins its two notes: those between are not said
  // to be in it.
  const past =
    voiceOf(first) === voiceOf(last)
      ? voice.filter(
          (n) => n.start >= span.start - EPS && n.start <= span.end + EPS,
        )
      : [];
  const arc = slurArc({
    from: { bar: bar(span.from), y: space.beatToY(span.start) },
    to: { bar: bar(span.to), y: space.beatToY(span.end) },
    past: past.flatMap((n) => space.noteToRect(n) ?? []),
    bows: second ? "left" : "right",
    distance,
    width: space.width,
  });
  return (
    arc && {
      drawing: (
        <path
          d={arc.path}
          fill={space.ink}
          stroke={space.ink}
          strokeWidth={0.3}
          opacity={0.7}
          data-roll-slur={distance}
        />
      ),
      boxes: [],
      lines: [arc.line],
      says: long ? SIGNS.longSlur : SIGNS.slur,
    }
  );
}
