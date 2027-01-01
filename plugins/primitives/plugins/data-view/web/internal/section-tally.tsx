import { createContext, useContext, useEffect, useMemo } from "react";
import type { ReactNode } from "react";
import {
  rolePickClass,
  rolePickScope,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import {
  dataPart,
  sumSectionCounts,
  type DataViewSection,
  type DataViewTally,
  type DataViewTallyNoun,
  type SectionCount,
} from "../../core";

// The toolbar's tally ("3,515 songs · 17 groups"): what the active view
// draws, counted where it is partitioned — the shared section pipeline
// (`useDataViewSections`) — and reported UP to the host, which files it under
// the instance that reported it (the expand-all's pattern). The toolbar sits
// outside the view, so only the view's own sections can say how many rows and
// groups it shows; recounting them in the toolbar would be a second pipeline
// that could disagree with the first.

/** Where the active view's sections report their tally; `null` = nobody asked
 *  (a surface without `tally`), so the pipeline reports nothing. */
const SectionTallyContext = createContext<
  ((tally: DataViewTally | null) => void) | null
>(null);

/** Mounted by the host around the active view while the surface asks for a
 *  tally (`DataViewBaseProps.tally`). */
export const SectionTallyProvider = SectionTallyContext.Provider;

/**
 * The tally of a view's sections: the rows its top-level sections hold (a
 * nested section's count already covers its subtree, so only roots are
 * summed) and — while grouped — how many top-level groups there are. Both are
 * lower bounds while any count is: rows not read yet may hold more rows and
 * more groups. So is the number of groups while the server has more of them to
 * list (`unlisted`), and the rows' unless it says how many there are in all.
 */
export function tallyOfSections<TRow>(
  sections: readonly DataViewSection<TRow>[],
  grouped: boolean,
  /** The distinct rows, when a row may sit in several sections (a
   *  multi-valued group-by, `countPlacedRows`): the row counts once. */
  placedRows: number | null = null,
  /** The server has groups it has not listed yet; `rowsTotal`, the rows of
   *  every group, when known. `null` — every group is here. */
  unlisted: { rowsTotal: number | null } | null = null,
): DataViewTally {
  const roots = sections.filter(
    (s) => s.nesting === undefined || s.nesting.depth === 0,
  );
  const summed = sumSectionCounts(roots.map((s) => s.count));
  const rows: SectionCount =
    placedRows === null ? summed : { kind: summed.kind, n: placedRows };
  if (unlisted !== null) {
    const { rowsTotal } = unlisted;
    return {
      rows:
        rowsTotal === null
          ? { kind: "atLeast", n: rows.n }
          : // Never below the rows the groups count (a total a write ago).
            { kind: "exact", n: Math.max(rowsTotal, rows.n) },
      groups: grouped ? { kind: "atLeast", n: roots.length } : null,
    };
  }
  return {
    rows,
    groups: grouped ? { kind: rows.kind, n: roots.length } : null,
  };
}

/**
 * Reports a view's sections to the host's tally, when one was asked for — a
 * no-op otherwise. Called by `useDataViewSections`, so every view drawn
 * through it reports with no code of its own; a view that partitions
 * otherwise reports nothing, and the toolbar draws no tally for it (not
 * known, never a zero). Withdrawn on unmount.
 */
export function useReportSectionTally<TRow>(
  sections: readonly DataViewSection<TRow>[],
  grouped: boolean,
  placedRows: number | null = null,
  unlisted: { rowsTotal: number | null } | null = null,
): void {
  const report = useContext(SectionTallyContext);
  const tally = useMemo(
    () =>
      report === null
        ? null
        : tallyOfSections(sections, grouped, placedRows, unlisted),
    [report, sections, grouped, placedRows, unlisted],
  );
  const spelled = tally === null ? null : JSON.stringify(tally);
  useEffect(() => {
    if (report === null || spelled === null) return;
    report(JSON.parse(spelled) as DataViewTally);
  }, [report, spelled]);
  useEffect(() => {
    if (report === null) return;
    return () => report(null);
  }, [report]);
}

const NUMBER = new Intl.NumberFormat();

/** One count in words: "3,515 songs", "30+ songs". */
function countWords(count: SectionCount, noun: DataViewTallyNoun): string {
  const n = NUMBER.format(count.n);
  const more = count.kind === "exact" ? "" : "+";
  const word = count.kind === "exact" && count.n === 1 ? noun.one : noun.other;
  return `${n}${more} ${word}`;
}

/** The tally in words: "3,515 songs · 17 groups" (the groups only while
 *  grouped). */
export function tallyWords(
  tally: DataViewTally,
  noun: DataViewTallyNoun,
): string {
  const rows = countWords(tally.rows, noun);
  return tally.groups === null
    ? rows
    : `${rows} · ${countWords(tally.groups, { one: "group", other: "groups" })}`;
}

/** The toolbar's tally part (`ToolbarParts.tally`): the words, in the
 *  `tally` pick and `tallyInk`. */
export function DataViewTallyText({
  tally,
  noun,
}: {
  tally: DataViewTally;
  noun: DataViewTallyNoun;
}): ReactNode {
  // Spelled with the pick's scope and class rather than `<Text pick>`,
  // which in a single-line row would add a native `title`; rigid, like
  // every other part of the tools pill.
  const pick = DATA_VIEW_PICKS.tally;
  return (
    <span
      className={cn(
        "text-tally-ink tabular-nums whitespace-nowrap",
        rolePickClass(pick.fallback),
        rigidClass(),
      )}
      style={rolePickScope(pick)}
      {...dataPart("dv.tally")}
    >
      {tallyWords(tally, noun)}
    </span>
  );
}
