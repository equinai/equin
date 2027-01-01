import type {
  FieldDef,
  FieldGrouping,
  GroupByRule,
  PropertyEntry,
  SettledPropertyEntry,
} from "../../core";

/**
 * The field whose value every group heading names, or `null`: the view is
 * grouped, one section per value (`oneBucketPerValue`). A coarser grouping (a
 * date by year, a name by its first letter) and a multi-valued field (a song
 * under one of its tags) say less than the row does, so they name none.
 */
export function headingFieldOf(
  groupBy: GroupByRule | undefined,
  fields: readonly FieldDef<unknown>[],
  resolveGrouping: (typeId: string, groupingId: string) => FieldGrouping,
): string | null {
  if (groupBy === undefined) return null;
  const field = fields.find((f) => f.id === groupBy.fieldId);
  if (field === undefined) return null;
  const grouping = resolveGrouping(field.type ?? "text", groupBy.groupingId);
  return namesItsValue(field, grouping) ? field.id : null;
}

/** Whether the headings of `field` grouped by `grouping` each name one value
 *  of it, whole. */
export function namesItsValue(
  field: FieldDef<unknown>,
  grouping: FieldGrouping,
): boolean {
  return field.value !== undefined && grouping.oneBucketPerValue === true;
}

/** Whether a stored entry is left out of the rows under `headingField`
 *  because the headings name its value. */
export function isNamedByHeading(
  entry: { id: string; hideWhenGrouped?: true },
  headingField: string | null,
): boolean {
  return entry.hideWhenGrouped === true && entry.id === headingField;
}

const isSettled = (entry: PropertyEntry): entry is SettledPropertyEntry =>
  entry.hideWhenGrouped === undefined;

/**
 * The stored Properties list, settled for the grouping in effect: a
 * `hideWhenGrouped` entry is `hidden` while the headings name its field
 * (`headingFieldOf`), and an ordinary entry otherwise.
 */
export function settleProperties(
  properties: PropertyEntry[] | null | undefined,
  headingField: string | null,
): SettledPropertyEntry[] | null {
  if (properties == null) return null;
  // No condition in it (nearly every list): the stored array itself, so what
  // is memoized on it holds.
  if (properties.every(isSettled)) return properties;
  return properties.map(({ hideWhenGrouped, ...entry }) =>
    isNamedByHeading({ id: entry.id, hideWhenGrouped }, headingField)
      ? { ...entry, hidden: true as const }
      : entry,
  );
}
