import type { DataViewRowEntry, DataViewSection } from "./types";

/**
 * Where a view draws each row: ONE place per key — the section it is in, and
 * the entry it is drawn beneath (an attached row, a fold row's member; `null`
 * for a row of the section itself).
 *
 * A copy of a row can outlive the render that listed it — a fold away keeps
 * drawing the elements of its last open render, however long that takes (in a
 * hidden tab, for ever: no animation frame runs). No listing of the DATA can
 * take a row out of elements already rendered, so the row itself asks, each
 * time the places change, whether it is still drawn where it stands
 * (`DrawnAt`, web). Whatever holds the old copy, it draws nothing from the
 * very commit that lists the row elsewhere (report-1797369717-ocsq8d).
 */
export type DrawnPlaceMap = ReadonlyMap<string, string>;

/** The place of an entry of `section` (its key), drawn beneath `under`. */
export function drawnPlace(
  section: string | null,
  under: string | null,
): string {
  return JSON.stringify([section, under]);
}

/** One key drawn at two places at once by what the sources list. */
export interface DoubledRow {
  key: string;
  /** Where it is drawn: the first place that draws it. */
  drawn: string;
  /** Where it is not. */
  refused: string;
}

export interface DrawnPlaces {
  places: DrawnPlaceMap;
  doubled: readonly DoubledRow[];
}

export interface DrawnPlacesOptions<TRow> {
  /** The collapsed sections: they, and the sections nested in them, draw no
   *  row. */
  collapsed?: ReadonlySet<string>;
  /** The entries beneath an entry when not its `children` (an open fold row's
   *  own read), and whether it is open onto them. Absent: `children`, open. */
  beneath?: (entry: DataViewRowEntry<TRow>) => {
    entries: readonly DataViewRowEntry<TRow>[];
    open: boolean;
  };
}

/**
 * The place of every row `sections` list.
 *
 * A key listed twice is at the first place that DRAWS it — a collapsed
 * section, or an entry closed onto what is beneath it, lists rows without
 * drawing them, and must not take a row from where it shows. Listed only
 * where nothing is drawn, it is at the first of those. `doubled` holds the
 * keys two places draw.
 *
 * An aggregate's members stand where their entry does, unless they are listed
 * themselves: a held copy keyed by one of them is the same group.
 */
export function drawnPlacesOf<TRow>(
  sections: readonly DataViewSection<TRow>[],
  { collapsed, beneath }: DrawnPlacesOptions<TRow> = {},
): DrawnPlaces {
  const drawn = new Map<string, string>();
  const listed: [key: string, place: string][] = [];
  const members: [key: string, place: string][] = [];
  const doubled: DoubledRow[] = [];
  const visit = (
    entry: DataViewRowEntry<TRow>,
    section: string | null,
    under: string | null,
    draws: boolean,
  ): void => {
    const place = drawnPlace(section, under);
    if (draws) {
      const at = drawn.get(entry.key);
      if (at === undefined) drawn.set(entry.key, place);
      else if (at !== place)
        doubled.push({ key: entry.key, drawn: at, refused: place });
    } else listed.push([entry.key, place]);
    for (const key of entry.memberKeys ?? []) members.push([key, place]);
    const { entries, open } = beneath?.(entry) ?? {
      entries: entry.children ?? [],
      open: true,
    };
    for (const child of entries)
      visit(child, section, entry.key, draws && open);
  };
  // Nested sections come parent first.
  const shut = new Set<string>();
  for (const { key, nesting, entries } of sections) {
    const parent = nesting?.parentKey ?? null;
    if (
      key !== null &&
      (collapsed?.has(key) || (parent !== null && shut.has(parent)))
    )
      shut.add(key);
    const draws = key === null || !shut.has(key);
    for (const entry of entries) visit(entry, key, null, draws);
  }
  for (const [key, place] of [...listed, ...members])
    if (!drawn.has(key)) drawn.set(key, place);
  return { places: drawn, doubled };
}

/**
 * The places after a change: a key listed now is where it is listed, a key no
 * longer listed stays where it was LAST — a row leaving folds out there, and
 * an older copy of it still held somewhere else does not come back. So it
 * grows with the rows a mounted view has ever listed (two short strings each).
 * The same map back when nothing moved.
 */
export function movedPlaces(
  last: DrawnPlaceMap,
  now: DrawnPlaceMap,
): DrawnPlaceMap {
  let next: Map<string, string> | null = null;
  for (const [key, place] of now) {
    if (last.get(key) === place) continue;
    next ??= new Map(last);
    next.set(key, place);
  }
  return next ?? last;
}
