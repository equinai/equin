import { useMemo } from "react";
import {
  orderFieldsBySection,
  type FieldDef,
  type PropertyEntry,
  type Slot,
} from "../../core";
import { isNamedByHeading } from "./settle-properties";

export interface PropertyItem<TRow> {
  field: FieldDef<TRow>;
  /** Whether the rows draw it now: not switched off, and not left out because
   *  the group headings name it. */
  visible: boolean;
  /** Switched off by the user (`PropertyEntry.hidden`). */
  hidden: boolean;
  /** Left out while the view is grouped by it (`PropertyEntry.hideWhenGrouped`),
   *  whether or not it is now. */
  hideWhenGrouped: boolean;
  /** The slot the user moved the field to (`PropertyEntry.slot`), if any. */
  slot?: Slot;
}

export interface PropertiesController<TRow> {
  /** Ordered rows for the Properties list — EVERY field, hidden ones in their
   *  own place: the stored order, then the fields it does not list appended
   *  hidden (in schema order), band by band. */
  items: PropertyItem<TRow>[];
  /** Show or hide a field in place; materializes the full list on first edit.
   *  Showing a field the group headings name drops its `hideWhenGrouped`. */
  toggle: (id: string) => void;
  /** Reorder a field to `toIndex` within the `items` list. */
  move: (id: string, toIndex: number) => void;
  /** Reset to the schema default (null) — later-added fields shown again. */
  showAll: () => void;
  /** Move a field to a slot (showing it), or `null`: back to where the surface
   *  puts it. */
  moveToSlot: (id: string, slot: Slot | null) => void;
  /** Leave a field out of the rows while the view is grouped by it, or not. */
  setHideWhenGrouped: (id: string, on: boolean) => void;
  /** Every field back to the surface's placement; order and visibility kept. */
  resetSlots: () => void;
  /** True once an explicit list is stored (i.e. customized away from the default). */
  isCustomized: boolean;
  /** True when the user moved any field to a slot of their own. */
  slotsCustomized: boolean;
}

/** Reorder the display items so each section's fields are contiguous, reusing the
 *  ONE section-ordering rule rather than re-deriving it over the item wrapper. */
function orderItemsBySection<TRow>(
  items: PropertyItem<TRow>[],
  schema: FieldDef<TRow>[],
): PropertyItem<TRow>[] {
  const byFieldId = new Map(items.map((i) => [i.field.id, i]));
  return orderFieldsBySection(
    items.map((i) => i.field),
    // Band order from the SCHEMA: these items are stored-then-unlisted, so
    // their own order would decide the bands by accident.
    schema,
  ).map((field) => byFieldId.get(field.id)!);
}

/** arrayMove(items, from, to) — pure, immutable reorder. */
function arrayMove<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

/**
 * The ordered display list. Unconfigured (`null`) → the schema's own default
 * body set shown (every field except those declaring `visible: false`), in
 * schema order. Explicit list → the stored entries in stored order (dropping
 * ids the schema no longer carries), then the fields it does not list
 * appended HIDDEN in schema order — a field added after the view was
 * customized arrives hidden, at the end of its band.
 */
function propertyItems<TRow>(
  fields: FieldDef<TRow>[],
  properties: readonly PropertyEntry[] | null,
  headingField: string | null,
): PropertyItem<TRow>[] {
  if (properties == null) {
    // Seeded from the schema's own default (`FieldDef.visible`), NOT from a
    // hardcoded `true` — otherwise a `visible: false` field would render
    // shown here while `resolveBodyFields` kept it out of the body, and the
    // toggle would silently do nothing on its first click.
    return fields.map((field) => ({
      field,
      visible: field.visible !== false,
      hidden: field.visible === false,
      hideWhenGrouped: false,
    }));
  }
  const byId = new Map(fields.map((f) => [f.id, f]));
  const listed = new Set<string>();
  const ordered: PropertyItem<TRow>[] = [];
  for (const entry of properties) {
    const field = byId.get(entry.id);
    if (!field || listed.has(entry.id)) continue;
    listed.add(entry.id);
    ordered.push({
      field,
      visible: !entry.hidden && !isNamedByHeading(entry, headingField),
      hidden: entry.hidden === true,
      hideWhenGrouped: entry.hideWhenGrouped === true,
      ...(entry.slot ? { slot: entry.slot } : {}),
    });
  }
  for (const field of fields) {
    if (!listed.has(field.id)) {
      ordered.push({
        field,
        visible: false,
        hidden: true,
        hideWhenGrouped: false,
      });
    }
  }
  // Band by band, matching `resolveBodyFields`. Two things follow, and both
  // are the point: a section is one contiguous run (so the list draws one
  // heading per source), and the displayed order still IS the body order —
  // the commit below writes exactly this order back.
  return orderItemsBySection(ordered, fields);
}

/** The stored Properties list for `items`, in their order — every field, the
 *  switched-off ones `hidden`. */
function propertyEntriesOf<TRow>(
  items: readonly PropertyItem<TRow>[],
): PropertyEntry[] {
  return items.map((i) => ({
    id: i.field.id,
    ...(i.hidden ? { hidden: true as const } : {}),
    ...(i.hideWhenGrouped ? { hideWhenGrouped: true as const } : {}),
    ...(i.slot ? { slot: i.slot } : {}),
  }));
}

/**
 * The Properties list with `fieldId` hidden in place — the write a Properties
 * toggle makes (`usePropertiesController`), for a view that hides a field on
 * its own (a table column's Hide).
 */
export function withFieldHidden<TRow>(
  fields: FieldDef<TRow>[],
  properties: readonly PropertyEntry[] | null,
  fieldId: string,
): PropertyEntry[] {
  return propertyEntriesOf(
    // Which fields the headings name decides `visible`, never what is stored.
    propertyItems(fields, properties, null).map((i) =>
      i.field.id === fieldId ? { ...i, hidden: true } : i,
    ),
  );
}

/**
 * Builder-facing controller for the per-view-instance Properties list (Notion
 * "Properties"). Mirrors `useSortController`'s shape (memoized facade, flat):
 * every action computes the next ordered `items` immutably, then commits the
 * WHOLE list — every field, `hidden: true` on the ones switched off — through
 * `setProperties` (the host binds that to `setProperties(activeViewId, …)` →
 * `updateView({ properties }, { merge: true })`). Writing the hidden fields too
 * is the point: a field hidden then shown again comes back where it was.
 *
 * `null` (unconfigured) renders the schema's own default body set shown (every
 * field except those declaring `FieldDef.visible: false`) in schema order; the
 * first `toggle`/`move` materializes the explicit list. `showAll()` resets to
 * `null` — back to the schema default, NOT to "everything": a `visible: false`
 * field returns to hidden.
 *
 * `headingField` is the field the group headings name (`headingFieldOf`): it
 * decides which `hideWhenGrouped` fields the rows leave out now.
 */
export function usePropertiesController<TRow>(
  fields: FieldDef<TRow>[],
  properties: readonly PropertyEntry[] | null,
  setProperties: (entries: PropertyEntry[] | null) => void,
  headingField: string | null,
): PropertiesController<TRow> {
  // The ordered display list (`propertyItems`).
  const items = useMemo<PropertyItem<TRow>[]>(
    () => propertyItems(fields, properties, headingField),
    [fields, properties, headingField],
  );

  const isCustomized = properties != null;

  return useMemo(() => {
    // Shown now, whatever left it out: switched on, and no longer left out
    // for the grouping in effect.
    const shown = (i: PropertyItem<TRow>): PropertyItem<TRow> => ({
      ...i,
      hidden: false,
      hideWhenGrouped: i.hideWhenGrouped && i.field.id !== headingField,
    });
    // Commit every field in `next` list order — the single write path.
    const commit = (next: PropertyItem<TRow>[]) =>
      setProperties(propertyEntriesOf(next));

    const toggle = (id: string) => {
      commit(
        items.map((i) => {
          if (i.field.id !== id) return i;
          if (i.visible) return { ...i, hidden: true };
          return shown(i);
        }),
      );
    };
    const move = (id: string, toIndex: number) => {
      const from = items.findIndex((i) => i.field.id === id);
      if (from === -1 || from === toIndex) return;
      commit(arrayMove(items, from, toIndex));
    };
    const showAll = () => setProperties(null);
    const moveToSlot = (id: string, slot: Slot | null) => {
      commit(
        items.map((i) =>
          i.field.id !== id
            ? i
            : slot === null
              ? { ...shown(i), slot: undefined }
              : { ...shown(i), slot },
        ),
      );
    };
    const setHideWhenGrouped = (id: string, on: boolean) => {
      commit(
        items.map((i) =>
          i.field.id === id ? { ...i, hideWhenGrouped: on } : i,
        ),
      );
    };
    const resetSlots = () => {
      commit(items.map((i) => ({ ...i, slot: undefined })));
    };
    const slotsCustomized = items.some((i) => i.slot !== undefined);

    return {
      items,
      toggle,
      move,
      showAll,
      moveToSlot,
      setHideWhenGrouped,
      resetSlots,
      isCustomized,
      slotsCustomized,
    };
  }, [items, setProperties, isCustomized, headingField]);
}
