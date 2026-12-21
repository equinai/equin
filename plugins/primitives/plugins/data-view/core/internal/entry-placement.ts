import type { DataViewRowEntry, DataViewSection } from "./types";

/**
 * Where one placement of a row sits, when a row can sit in several sections
 * (see {@link DataViewRowEntry.placement}).
 */
export interface DataViewEntryPlacement {
  /** The row's own key (`rowKey(row)`) — the record's identity: selection,
   *  `hasChildren`, row reads, the activation and every write name it. */
  rowKey: string;
  /** The section this placement of the row sits in. */
  sectionKey: string;
}

/** Between a placement key's row key and its section key. */
const PLACEMENT_SEPARATOR = "\u0000";

/**
 * The entry key of one placement of a row: unique across the surface, so a
 * row drawn in two sections is two React keys, two focus stops and two
 * windowed items — never one key drawn twice.
 */
export function placementKey(rowKey: string, sectionKey: string): string {
  return `${rowKey}${PLACEMENT_SEPARATOR}${sectionKey}`;
}

/**
 * The record an entry key names: a placement key's row key
 * ({@link placementKey}'s inverse), else the key itself. For what reads
 * entries by their drawn key (`data-row-key`, the rows on screen) and must
 * name records — a row read is one per record, however many places it is
 * drawn in. A key starting with the separator (a fold row's) is not a
 * placement.
 */
export function recordKeyOf(entryKey: string): string {
  const at = entryKey.indexOf(PLACEMENT_SEPARATOR);
  return at > 0 ? entryKey.slice(0, at) : entryKey;
}

/**
 * The key of the RECORD an entry draws: its placement's row key, else its own
 * key (an entry of a single-valued partition is keyed by its row). Every read
 * of a row's identity off an entry — the selected row, `hasChildren`, a row
 * read's scope, a multi-select tick — goes through this; the entry's own `key`
 * is its place in the drawing (React key, focus stop, window item).
 */
export function entryRowKey(entry: DataViewRowEntry<unknown>): string {
  return entry.placement?.rowKey ?? entry.key;
}

/**
 * Where a record asked for by its key (`selectedRowId`, `openRowId`) is drawn:
 * the key of its first placement in `sections` (attached rows included) when
 * its rows are placed, else the key itself — a focus group's preferred stop,
 * an opened card, a reveal.
 */
export function placedEntryKey(
  sections: readonly Pick<DataViewSection<unknown>, "entries">[],
  rowKey: string,
): string {
  const find = (
    entries: readonly DataViewRowEntry<unknown>[],
  ): string | undefined => {
    for (const entry of entries) {
      if (entry.placement?.rowKey === rowKey) return entry.key;
      const inChildren = entry.children ? find(entry.children) : undefined;
      if (inChildren !== undefined) return inChildren;
    }
    return undefined;
  };
  for (const section of sections) {
    const key = find(section.entries);
    if (key !== undefined) return key;
  }
  return rowKey;
}
