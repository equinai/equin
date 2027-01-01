/** How a printed note is drawn instead of in plain ink. */
export interface NotePaint {
  readonly color?: string;
  /** Only its head: the stem, the accidental and the dots stay ink. */
  readonly headOnly?: true;
  /** Let down, for the others to stand out. */
  readonly faint?: true;
}

/** Who paints, the last over the others: a note wears one paint at a time. */
const RANKS = ["marked", "sounding", "pointed"] as const;
export type PaintRank = (typeof RANKS)[number];

type Painted = Partial<Record<PaintRank, NotePaint>>;
const painted = new WeakMap<SVGElement, Painted>();

function wear(note: SVGElement, paints: Painted): void {
  const paint = RANKS.reduce<NotePaint | undefined>(
    (top, rank) => paints[rank] ?? top,
    undefined,
  );
  const head = note.querySelector<SVGElement>(".notehead");
  const set = (el: SVGElement | null, color: string) => {
    if (el === null) return;
    el.style.color = color;
    el.style.fill = color;
  };
  const color = paint?.color ?? "";
  set(note, paint?.headOnly ? "" : color);
  set(head, paint?.headOnly ? color : "");
  note.style.opacity = paint?.faint ? "0.25" : "";
}

/**
 * Paint the notes of one line, by note id, until the answer is called. The
 * line's markup is not React's, so this is the only writer of its notes' style.
 */
export function paintNotes(
  svg: SVGSVGElement,
  rank: PaintRank,
  notes: ReadonlyMap<string, NotePaint>,
): () => void {
  const undo: (() => void)[] = [];
  for (const [id, paint] of notes) {
    const note = svg.querySelector<SVGElement>(`#${CSS.escape(id)}`);
    if (note === null) continue;
    const paints = painted.get(note) ?? {};
    painted.set(note, paints);
    paints[rank] = paint;
    wear(note, paints);
    undo.push(() => {
      // Another paint of this rank has taken its place.
      if (paints[rank] !== paint) return;
      delete paints[rank];
      wear(note, paints);
    });
  }
  return () => undo.forEach((u) => u());
}
