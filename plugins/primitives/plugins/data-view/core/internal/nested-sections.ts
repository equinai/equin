import type { DataViewRowEntry, DataViewSection } from "./types";
import { entryRowKey } from "./entry-placement";

/**
 * The sections a grouped view draws, given which ones are collapsed: every
 * section but those with a collapsed ANCESTOR (via `nesting.parentKey`). A
 * collapsed section itself stays — its header is what reopens it; its own body
 * is the renderer's to hide.
 *
 * Every view applies it (the flat views through `GroupedSections`, the table
 * over its group rows), so no view can show a collapsed parent's children.
 * Flat sections (no `nesting`) pass through untouched. Relies on tree order —
 * a parent precedes its descendants, which `partitionIntoSections` guarantees.
 */
export function visibleSections<
  S extends Pick<DataViewSection<unknown>, "key" | "nesting">,
>(sections: readonly S[], collapsed: ReadonlySet<string> | undefined): S[] {
  if (!collapsed || collapsed.size === 0) return [...sections];
  // Keys whose descendants are hidden: a collapsed section, and any hidden one.
  const hiding = new Set<string>();
  const out: S[] = [];
  for (const section of sections) {
    const parentKey = section.nesting?.parentKey ?? null;
    const hidden = parentKey !== null && hiding.has(parentKey);
    if (section.key !== null && (hidden || collapsed.has(section.key))) {
      hiding.add(section.key);
    }
    if (!hidden) out.push(section);
  }
  return out;
}

/** Whether `entries` draw the row `rowKey` — at their own place, or inside
 *  one (an attached row, an aggregate's or a fold row's member entries). A
 *  placed entry draws its record (`entryRowKey`). */
function entriesHold(
  entries: readonly Pick<
    DataViewRowEntry<unknown>,
    "key" | "children" | "placement"
  >[],
  rowKey: string,
): boolean {
  for (const entry of entries) {
    if (entryRowKey(entry as DataViewRowEntry<unknown>) === rowKey) return true;
    if (entry.children && entriesHold(entry.children, rowKey)) return true;
  }
  return false;
}

/**
 * The keys of the sections holding the row `rowKey`: every section whose
 * entries hold it (several, when its rows are placed by a multi-valued
 * group-by), and every ancestor of each (via `nesting.parentKey`). A view marks a COLLAPSED header among them, so a
 * selected row folded out of sight can still be found — its group says it
 * holds the selection. Empty when `rowKey` is `undefined` or no section
 * holds it.
 */
export function sectionsHoldingRow(
  sections: readonly Pick<
    DataViewSection<unknown>,
    "key" | "nesting" | "entries"
  >[],
  rowKey: string | undefined,
): ReadonlySet<string> {
  const holding = new Set<string>();
  if (rowKey === undefined) return holding;
  const holders = sections.filter(
    (section) => section.key !== null && entriesHold(section.entries, rowKey),
  );
  if (holders.length === 0) return holding;
  const parentOf = new Map<string, string | null>();
  for (const section of sections) {
    if (section.key !== null)
      parentOf.set(section.key, section.nesting?.parentKey ?? null);
  }
  for (const holder of holders) {
    let key: string | null = holder.key;
    while (key !== null && !holding.has(key)) {
      holding.add(key);
      key = parentOf.get(key) ?? null;
    }
  }
  return holding;
}
