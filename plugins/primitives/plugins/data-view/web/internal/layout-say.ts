import type { DataViewViewOptions, Slot } from "../../core";

/** The reading column and pins one layout is drawn with. */
export interface LayoutSay {
  /**
   * What the band surface publishes as `--dv-measure`: `undefined` when no
   * layout of the surface has a column (no column box at all, as before),
   * else this layout's width — `"none"` for a layout with no column of its
   * own, so the box (and the band and body inside it) stays mounted across
   * a layout toggle and only its width changes.
   */
  measure: string | undefined;
  /** Whether THIS layout is drawn in a column (the band's row follows it). */
  measured: boolean;
  /** The surface's pins with this layout's laid over them, per field. */
  place: Readonly<Record<string, Slot>> | undefined;
}

/**
 * Resolve one layout's say over the surface's: `viewOptions[type].measure`
 * over the surface's `measure`, `viewOptions[type].place` over its `place`
 * field by field (the user's own `PropertyEntry.slot` still wins, later, in
 * the placement engine).
 */
export function resolveLayoutSay(
  viewOptions: DataViewViewOptions | undefined,
  type: string,
  surface: {
    measure: string | undefined;
    place: Readonly<Record<string, Slot>> | undefined;
  },
): LayoutSay {
  const own = viewOptions?.[type];
  const width = own?.measure ?? surface.measure;
  const columned =
    surface.measure !== undefined || anyLayoutMeasure(viewOptions);
  const place =
    own?.place === undefined
      ? surface.place
      : { ...(surface.place ?? {}), ...own.place };
  return {
    measure: columned ? (width ?? "none") : undefined,
    measured: width !== undefined,
    place,
  };
}

/** Whether any layout of the surface declares its own reading column. */
export function anyLayoutMeasure(
  viewOptions: DataViewViewOptions | undefined,
): boolean {
  return Object.values(viewOptions ?? {}).some((o) => o?.measure !== undefined);
}

/**
 * A view's options without the layout's say: `measure` and `place` in
 * `viewOptions[type]` are read by the host and reserved there, so a view
 * never receives them (nor can declare an option of either name).
 */
export function withoutLayoutSay(options: object): object {
  if (!("measure" in options) && !("place" in options)) return options;
  const {
    measure: _measure,
    place: _place,
    ...rest
  } = options as Record<string, unknown>;
  return rest;
}
