/** Reads what a `<note>` says about how to play it. */
import { child, childrenNamed, childText, type XmlElement } from "../xml";
import type {
  Arpeggio,
  PlayingSigns,
  Ornament,
  OrnamentKind,
  Slide,
  Tremolo,
} from "./model";

const ORNAMENTS: Record<string, OrnamentKind> = {
  "trill-mark": "trill",
  "wavy-line": "trill",
  // MusicXML names the signs: <mordent> is the one with the vertical line.
  mordent: "lower-mordent",
  "inverted-mordent": "upper-mordent",
  shake: "upper-mordent",
  turn: "turn",
  haydn: "turn",
  "vertical-turn": "turn",
  "inverted-turn": "inverted-turn",
  "inverted-vertical-turn": "inverted-turn",
  "delayed-turn": "delayed-turn",
  "delayed-inverted-turn": "delayed-inverted-turn",
  schleifer: "slide-up",
};

/** How much of its length an articulated note sounds for. */
const SHARES: Record<string, number> = {
  staccato: 0.5,
  staccatissimo: 0.25,
  spiccato: 0.25,
  "detached-legato": 0.75,
};
const ACCENTS: Record<string, number> = {
  accent: 15,
  "strong-accent": 25,
  "soft-accent": 8,
  stress: 8,
  unstress: -8,
};

const ALTERS: Record<string, number> = {
  sharp: 1,
  natural: 0,
  flat: -1,
  "double-sharp": 2,
  "sharp-sharp": 2,
  "flat-flat": -2,
  "natural-sharp": 1,
  "natural-flat": -1,
};

/** Marks standing for an unmeasured tremolo. */
const UNMEASURED_MARKS = 3;

function percent(text: string | undefined): number | null {
  const n = Number(text);
  return text === undefined || !Number.isFinite(n) ? null : n;
}

function readOrnament(groups: readonly XmlElement[]): Ornament | null {
  for (const group of groups) {
    const at = group.children.findIndex((e) => e.name in ORNAMENTS);
    if (at < 0) continue;
    const sign = group.children[at]!;
    const ornament: Ornament = {
      kind: ORNAMENTS[sign.name]!,
      above: null,
      below: null,
      fromUpper:
        sign.name === "trill-mark" && sign.attrs["start-note"] === "upper",
      from: 0,
    };
    for (const mark of childrenNamed(group, "accidental-mark")) {
      const alter = ALTERS[mark.text];
      if (alter === undefined) continue;
      if (mark.attrs.placement === "below") ornament.below = alter;
      else ornament.above = alter;
    }
    return ornament;
  }
  return null;
}

function readTremolo(
  groups: readonly XmlElement[],
  typeBeats: number | undefined,
): Tremolo | null {
  const el = groups
    .map((g) => child(g, "tremolo"))
    .find((t) => t !== undefined);
  if (!el) return null;
  const marks = Number(el.text) || UNMEASURED_MARKS;
  const { type } = el.attrs;
  return {
    role: type === "start" || type === "stop" ? type : "single",
    // The marks count as beams; a note shorter than a quarter has its own.
    unit: Math.min(1, typeBeats ?? 1) / 2 ** marks,
  };
}

/** `divisions` per quarter; `typeBeats` the beats of the note's `<type>`. */
export function readSigns(
  note: XmlElement,
  divisions: number | null,
  typeBeats: number | undefined,
): PlayingSigns {
  const notations = childrenNamed(note, "notations").flatMap((n) => n.children);
  const named = (name: string) => notations.filter((n) => n.name === name);
  const articulations = named("articulations").flatMap((a) =>
    a.children.map((c) => c.name),
  );
  const ornaments = named("ornaments");

  const shares = articulations.flatMap((a) => SHARES[a] ?? []);
  // A dot under a tenuto line is a detached legato.
  const share =
    articulations.includes("tenuto") && shares.length > 0
      ? SHARES["detached-legato"]!
      : Math.min(1, ...shares);

  const mark = named("arpeggiate")[0];
  const arpeggio: Arpeggio | null = mark
    ? {
        number: mark.attrs.number ?? "1",
        down: mark.attrs.direction === "down",
      }
    : null;

  const slides = notations.flatMap((n): Slide[] => {
    if (n.name !== "glissando" && n.name !== "slide") return [];
    const { type, number = "1" } = n.attrs;
    return type === "start" || type === "stop"
      ? [{ kind: n.name, end: type, number }]
      : [];
  });

  const offset = (name: string) =>
    (Number(note.attrs[name] ?? 0) || 0) / (divisions ?? 1);
  const grace = child(note, "grace");
  return {
    ornament: readOrnament(ornaments),
    arpeggio,
    tremolo: readTremolo(ornaments, typeBeats),
    slides,
    share,
    accent: articulations
      .map((a) => ACCENTS[a] ?? 0)
      .reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0),
    breath:
      articulations.includes("breath-mark") ||
      articulations.includes("caesura"),
    attack: offset("attack"),
    release: offset("release"),
    stealPrevious: percent(grace?.attrs["steal-time-previous"]),
    stealFollowing: percent(grace?.attrs["steal-time-following"]),
  };
}

/**
 * What a chord's notes share: one of them carries the dot, the accent or the
 * tremolo of all. An ornament, a slide and a roll are each note's own.
 */
export function chordSigns(
  notes: readonly PlayingSigns[],
): Pick<PlayingSigns, "share" | "accent" | "breath" | "tremolo"> {
  return {
    share: Math.min(...notes.map((n) => n.share)),
    accent: notes
      .map((n) => n.accent)
      .reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)),
    breath: notes.some((n) => n.breath),
    tremolo: notes.find((n) => n.tremolo !== null)?.tremolo ?? null,
  };
}

/** Whether the note, or rest, is held (`fermata`) or followed by a pause. */
export function readPause(note: XmlElement): "fermata" | "caesura" | null {
  for (const n of childrenNamed(note, "notations")) {
    if (child(n, "fermata")) return "fermata";
    if (childrenNamed(n, "articulations").some((a) => child(a, "caesura")))
      return "caesura";
  }
  return null;
}

/** The passes of a repeated section a note is played on; null = all. */
export function readPassesOnly(note: XmlElement): readonly number[] | null {
  const text = note.attrs["time-only"] ?? childText(note, "time-only");
  return text === undefined ? null : text.split(/[,\s]+/).map(Number);
}
