import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  drawnPlace,
  drawnPlacesOf,
  movedPlaces,
  type DataViewSection,
  type DrawnPlaceMap,
  type DrawnPlacesOptions,
} from "@plugins/primitives/plugins/data-view/core";

const Places = createContext<DrawnPlaceMap | null>(null);

/** How long two places must go on drawing one key before it is reported: a
 *  row moving between two live reads is in both until the second one lands. */
const DOUBLED_REPORT_MS = 5000;

/** A key the view's sources draw at two places at once. */
export class DoubledRowError extends Error {
  override readonly name = "DoubledRowError";
}

/**
 * Around a view's sections: publishes the ONE place each row is drawn at, read
 * from the sections as they are laid out now (`drawnPlacesOf`, core). Every
 * row draws through {@link DrawnAt}.
 *
 * It reaches rows by context on purpose: a fold away keeps drawing the
 * elements of its last open render, which no prop reaches any more, and a
 * context does.
 *
 * A key the sources draw at two places is drawn at the first alone and, once
 * that has lasted, reported naming both (an uncaught `DoubledRowError`, which
 * leaves the page up). Compensates for: rows arrive as separate lists (sections, attached
 * rows, a fold's own read) that no type can say are disjoint.
 */
export function DrawnPlaces({
  sections,
  collapsed,
  beneath,
  children,
}: DrawnPlacesOptions<unknown> & {
  sections: readonly DataViewSection<unknown>[];
  children: ReactNode;
}): ReactNode {
  const now = drawnPlacesOf(sections, { collapsed, beneath });
  const [last, setLast] = useState(now.places);
  const places = movedPlaces(last, now.places);
  if (places !== last) setLast(places);
  const faults = now.doubled
    .map(({ key, drawn, refused }) => `"${key}" at ${drawn} and at ${refused}`)
    .join("; ");
  useEffect(() => {
    if (faults === "") return;
    const timer = setTimeout(
      () =>
        reportError(
          new DoubledRowError(
            `data-view: one row at two places ([section, beneath]), drawn at ` +
              `the first only: ${faults}`,
          ),
        ),
      DOUBLED_REPORT_MS,
    );
    return () => clearTimeout(timer);
  }, [faults]);
  return <Places value={places}>{children}</Places>;
}

/**
 * One row of a view, at its place: draws its children while the row's place —
 * where the view lists it, else where it last did — is this one, else nothing.
 * It goes around everything the row draws, what is beneath it included, and
 * carries the row's React key.
 */
export function DrawnAt({
  rowKey,
  section,
  under = null,
  children,
}: {
  /** The entry's key (`DataViewRowEntry.key`). */
  rowKey: string;
  /** The section it is drawn in (`DataViewSection.key`). */
  section: string | null;
  /** The entry it is drawn beneath, by key. */
  under?: string | null;
  children: ReactNode;
}): ReactNode {
  const places = useContext(Places);
  if (places === null)
    throw new Error("data-view: a row is drawn outside `DrawnPlaces`");
  const place = places.get(rowKey);
  return place === undefined || place === drawnPlace(section, under)
    ? children
    : null;
}
