/**
 * The printed signs of a MusicXML document: what a `<note>`'s `<notations>` say,
 * what its directions' words are about, and how the two ends of a slur or a
 * hairpin are paired. Pure; `parse.ts` places the result on the Score.
 */
import type {
  Articulation,
  DirectionData,
  DynamicMark,
  Ornament,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { child, childrenNamed, type XmlElement } from "./xml";

// --- Names -------------------------------------------------------------------

const ARTICULATIONS: Record<string, readonly Articulation[]> = {
  staccato: ["staccato"],
  staccatissimo: ["staccatissimo"],
  tenuto: ["tenuto"],
  accent: ["accent"],
  "strong-accent": ["marcato"],
  "detached-legato": ["tenuto", "staccato"],
};

const ORNAMENTS: Record<string, Ornament> = {
  "trill-mark": "trill",
  mordent: "mordent",
  "inverted-mordent": "inverted-mordent",
  turn: "turn",
  "delayed-turn": "turn",
  "inverted-turn": "inverted-turn",
  "delayed-inverted-turn": "inverted-turn",
};

/** Accents of one moment: they leave the level in force as it is. */
const MOMENTARY: ReadonlySet<DynamicMark> = new Set<DynamicMark>([
  "sf",
  "sfz",
  "sffz",
  "fz",
  "rf",
  "rfz",
]);

/** Whether a dynamic sets the level from there on. */
export const setsLevel = (mark: DynamicMark): boolean => !MOMENTARY.has(mark);

// --- What a note carries -----------------------------------------------------

/** One end of a slur, as written. */
export interface SlurEnd {
  type: "start" | "stop";
  /** MusicXML's `number`, telling apart slurs open at the same time. */
  number: string;
}

/** The signs written on one `<note>`. */
export interface Notations {
  articulations: Articulation[];
  /** Written once for a whole chord, whichever of its notes holds it. */
  ornament: Ornament | null;
  fermata: boolean;
  /** Whether the chord's signs are printed under it. */
  below: boolean;
  /** An `<arpeggiate>`, with its `number` when it states one. */
  rolled: { number: string | null } | null;
  /** Stops first: a slur ending on a note frees its number for the next. */
  slurs: SlurEnd[];
}

/** Read a `<note>`'s signs. */
export function readNotations(note: XmlElement): Notations {
  const out: Notations = {
    articulations: [],
    ornament: null,
    fermata: false,
    below: false,
    rolled: null,
    slurs: [],
  };
  for (const notations of childrenNamed(note, "notations")) {
    for (const el of notations.children) {
      if (el.name === "articulations") {
        for (const a of el.children)
          for (const name of ARTICULATIONS[a.name] ?? [])
            if (!out.articulations.includes(name)) out.articulations.push(name);
      } else if (el.name === "ornaments") {
        for (const o of el.children) {
          const name = ORNAMENTS[o.name];
          if (name === undefined || out.ornament !== null) continue;
          out.ornament = name;
          if (o.attrs.placement === "below") out.below = true;
        }
      } else if (el.name === "fermata") {
        out.fermata = true;
        if (el.attrs.type === "inverted") out.below = true;
      } else if (el.name === "arpeggiate") {
        out.rolled = { number: el.attrs.number ?? null };
      } else if (el.name === "slur") {
        const type = el.attrs.type;
        if (type === "start" || type === "stop")
          out.slurs.push({ type, number: el.attrs.number ?? "1" });
      }
    }
  }
  out.slurs.sort(
    (a, b) => Number(a.type === "start") - Number(b.type === "start"),
  );
  return out;
}

// --- Words -------------------------------------------------------------------

/** `cresc.` / `dim.`: about loudness, whatever else the words say. */
const LOUDNESS =
  /\b(cresc|decresc|decres|dim|dimin|diminuendo|crescendo|decrescendo)\b/;
/** The stems of the words about speed, in the languages scores use. */
const TEMPO =
  /\b(grave|larg(o|hetto|amente)|lent(o|ement)?|langsam\w*|adagi\w*|andant\w*|moderat\w*|modere|massig\w*|allegr\w*|vivac\w*|vivo|vif|prest(o|issimo)|schnell\w*|vite|tempo|mouv\w*|moto|mosso|rit|ritard\w*|ritar|riten\w*|ritentuo|retenu|rall|rallent\w*|allarg\w*|slarg\w*|accel\w*|string|stringendo|stretto|affrett\w*|anim(ato|ando|ant|e)|cedez|serrez|rubato|swing|swung|shuffle|slow\w*|fast\w*)\b/;
/** Jumps in the order of play. They are structure, not a sign to play. */
const NAVIGATION =
  /^(dc|ds|da capo|dal segno|fine|to coda|al coda|coda|segno)\b/;

/**
 * A direction's words as one line, and what they are about; `null` when they say
 * nothing to show (a lone symbol, a jump such as "D.C. al Fine"). `setsTempo`:
 * the same direction also changes the tempo, which settles it.
 */
export function readWords(
  direction: XmlElement,
  setsTempo: boolean,
): DirectionData | null {
  const text = childrenNamed(direction, "direction-type")
    .flatMap((type) => childrenNamed(type, "words"))
    .map((w) => w.text)
    .join(" ")
    // Music-font characters, and the brackets left round a metronome mark.
    .replace(/[\uE000-\uF8FF]/gu, " ")
    .replace(/\s+/gu, " ")
    .replace(/\( ?\)/g, "")
    .replace(/ ([.,;:)])/g, "$1")
    .replace(/\( /g, "(")
    .trim();
  if (!/\p{L}/u.test(text)) return null;
  const plain = text
    .normalize("NFD")
    .replace(/[\p{M}.]/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss");
  if (NAVIGATION.test(plain)) return null;
  const tempo = setsTempo || (TEMPO.test(plain) && !LOUDNESS.test(plain));
  return { text, about: tempo ? "tempo" : "expression" };
}

/** Whether a direction states a tempo: a `<sound tempo>` or a metronome mark. */
export function statesTempo(direction: XmlElement): boolean {
  return (
    child(direction, "sound")?.attrs.tempo !== undefined ||
    childrenNamed(direction, "direction-type").some(
      (type) => child(type, "metronome") !== undefined,
    )
  );
}

// --- Pairing -----------------------------------------------------------------

/** One end of something drawn between two places. */
export interface End {
  type: "start" | "stop";
  number: string;
}

/** One end as played: a repeated bar plays its ends again. */
export interface PlayedEnd<E extends End> {
  end: E;
  /** Which played bar it is in. */
  pass: number;
}

/** The pairs of a part's ends, and the written ends that are in none. */
export interface Paired<E extends End> {
  pairs: { start: PlayedEnd<E>; stop: PlayedEnd<E> }[];
  unpaired: E[];
}

/**
 * Pair the ends met over the bars of `order`, by `number`, which is unique in
 * document order. A bar writes one voice after another, so a slur from a later
 * voice to an earlier one has its stop first in the document: a stop nothing is
 * open for waits for a start of its bar that comes before it in time.
 *
 * `longest` holds how many bars on a start may still be closed.
 */
function pairOver<E extends End>(
  bars: readonly (readonly E[])[],
  order: readonly number[],
  posOf: (end: E) => number,
  longest: ReadonlyMap<E, number>,
): Paired<E>["pairs"] {
  const pairs: Paired<E>["pairs"] = [];
  const open = new Map<string, PlayedEnd<E>>();
  order.forEach((bar, pass) => {
    const ends = bars[bar]!;
    const waiting = new Map<string, E>();
    const closed = new Set<E>();
    const close = (start: PlayedEnd<E>, stop: E): void => {
      pairs.push({ start, stop: { end: stop, pass } });
      closed.add(stop);
    };
    ends.forEach((e, i) => {
      if (closed.has(e)) return;
      const held = open.get(e.number);
      if (e.type === "stop") {
        if (held && (held.pass < pass || posOf(held.end) <= posOf(e))) {
          close(held, e);
          open.delete(e.number);
        } else {
          waiting.set(e.number, e);
        }
        return;
      }
      // Written just before the stop that frees its number, on the same beat.
      const freeing = held
        ? ends
            .slice(i + 1)
            .find(
              (s) =>
                s.type === "stop" &&
                s.number === e.number &&
                posOf(s) === posOf(e),
            )
        : undefined;
      if (held && freeing) close(held, freeing);
      const stop = waiting.get(e.number);
      if (stop && posOf(stop) > posOf(e)) {
        close({ end: e, pass }, stop);
        waiting.delete(e.number);
      } else {
        open.set(e.number, { end: e, pass });
      }
    });
    for (const [number, start] of open)
      if (pass - start.pass >= (longest.get(start.end) ?? Infinity))
        open.delete(number);
  });
  return pairs;
}

/**
 * Pair a part's ends over its played bars (`order`: the written bar each one
 * plays). Going by played order, a slur into a second ending takes the stop
 * printed there. Where no stop is printed there, or a repeat cuts the slur off, it
 * is left out of that pass: no start lasts more bars than it does as written.
 *
 * An end that pairs on no pass is `unpaired`.
 */
export function pairEnds<E extends End>(
  bars: readonly (readonly E[])[],
  order: readonly number[],
  posOf: (end: E) => number,
): Paired<E> {
  const written = pairOver(
    bars,
    bars.map((_, i) => i),
    posOf,
    new Map(),
  );
  const longest = new Map(
    written.map((p) => [p.start.end, p.stop.pass - p.start.pass]),
  );
  const pairs = pairOver(bars, order, posOf, longest);
  const paired = new Set(pairs.flatMap((p) => [p.start.end, p.stop.end]));
  const played = [...new Set(order)].sort((x, y) => x - y);
  return {
    pairs,
    unpaired: played.flatMap((i) => bars[i]!.filter((e) => !paired.has(e))),
  };
}

// --- Pedal -------------------------------------------------------------------

/** A `<pedal>` mark: the sustain pedal pressed, lifted, or both at once. */
export interface PedalMark {
  pos: number;
  type: "press" | "lift" | "change";
}

/** A `<pedal>`'s mark, or null for one that moves no sustain pedal. */
export function pedalMarkType(el: XmlElement): PedalMark["type"] | null {
  const type = el.attrs.type;
  if (type === "start") return "press";
  if (type === "stop") return "lift";
  if (type === "change") return "change";
  // `sostenuto` is another pedal; `continue`, `discontinue` and `resume` only
  // shape the printed line.
  return null;
}

/** One played bar, for {@link playPedal}. */
export interface PedalBar {
  marks: readonly PedalMark[];
  start: number;
  end: number;
  /** Whether the bar played next is not the one printed next. */
  jumps: boolean;
}

/**
 * How long after its written beat a press takes hold, in beats. A pianist presses
 * just after the strike. Taken on the beat itself, a press would catch the notes
 * that end there, and every pedal change would blur two harmonies.
 */
export const PRESS_DELAY = 1 / 64;

/**
 * The pedal's state changes over the played bars. A press while it is down is a
 * change. Where play jumps (a repeat) with the pedal down, it is lifted, unless
 * the next mark played is the one that ends this press.
 */
export function playPedal(
  bars: readonly PedalBar[],
): { beat: number; down: boolean }[] {
  const out: { beat: number; down: boolean }[] = [];
  let down = false;
  const set = (beat: number, to: boolean): void => {
    if (down === to) return;
    out.push({ beat: Math.max(beat, out.at(-1)?.beat ?? beat), down: to });
    down = to;
  };
  const byTime = bars.map((b) => [...b.marks].sort((x, y) => x.pos - y.pos));
  bars.forEach((bar, k) => {
    const marks = byTime[k]!;
    for (let i = 0; i < marks.length;) {
      const pos = marks[i]!.pos;
      let next = i;
      while (next < marks.length && marks[next]!.pos === pos) next++;
      const together = marks.slice(i, next);
      // With the pedal down, a lift and a press on one beat are a change,
      // whichever the document writes first.
      const presses = down
        ? together.some((m) => m.type !== "lift")
        : together.at(-1)!.type !== "lift";
      const beat = bar.start + pos;
      set(beat, false);
      if (presses) set(beat + PRESS_DELAY, true);
      i = next;
    }
    if (down && bar.jumps) {
      const first = byTime.slice(k + 1).find((m) => m.length > 0)?.[0];
      if (first === undefined || first.type === "press") set(bar.end, false);
    }
  });
  return out;
}
