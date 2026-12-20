import { useMemo } from "react";
import type { SegmentedQuickFilter } from "../../core";
import { useDataViewControls } from "../components/controls/controls-context";
import { lowerFilterGroup } from "./evaluate-filter";
import { keepLockedRules } from "./locked-rules";
import { applyQuickOption } from "./quick-filter";
import { useFilterClock } from "./use-filter-clock";
import { countRows } from "./use-view-row-counts";

/**
 * How many rows each option of a segmented quick filter would leave
 * (`SegmentedQuickFilter.counts`), by option id — or `null` when the quick
 * filter asks for none. Each count is the active view's filter with that
 * option PICKED (`applyQuickOption`, then the locked rules kept as the view's
 * `setFilter` keeps them — exactly what a click writes) over the
 * surface's rows in memory, so a count can never disagree with what the pick
 * then shows: the rest of the filter is kept, the field's rule replaced. The
 * search is not applied (a count says what the option holds, as a view's
 * count — `useViewRowCounts`).
 *
 * `undefined` for an option while its count is not known — the rows are
 * loading or failed (`rows` `null`), some are held out pending a value the
 * view reads (`rowsPending`), a row's value of a field the option's filter
 * reads is not known yet, or a rule does not resolve — so the
 * segment draws no number rather than a wrong one. A surface whose rows are
 * not whole (a live source, a consumer's `paging`) throws: what is held is a
 * window, and its count would be read as the option's.
 */
export function useQuickOptionCounts(
  qf: SegmentedQuickFilter,
): ReadonlyMap<string, number | undefined> | null {
  const controls = useDataViewControls();
  const { rowsWhole, fields, filter } = controls;
  // Rows held out while a value is read for them are rows a count misses.
  const rows = controls.rowsPending ? null : controls.rows;
  const { resolveOperatorSet } = filter;
  const asked = qf.counts === true;
  if (asked && !rowsWhole)
    throw new Error(
      `DataView quick filter "${qf.id}" asks for \`counts\`, but the surface does not hold its rows whole (a live \`source\`, or \`paging\`): an option's count cannot be known from the rows loaded.`,
    );
  const candidates = useMemo(
    () =>
      asked
        ? qf.options.map(
            (o) =>
              [
                o.id,
                // What a pick writes: the option's rewrite, then the view's
                // write path keeping its locked rules (`setFilter`).
                keepLockedRules(
                  filter.filter,
                  applyQuickOption(filter.filter, qf, o),
                ),
              ] as const,
          )
        : null,
    [asked, qf, filter.filter],
  );
  // One clock for every option, armed only while some option's filter reads it.
  const readsClock = useMemo(
    () =>
      rows !== null &&
      candidates !== null &&
      candidates.some(
        ([, f]) =>
          lowerFilterGroup(f, fields, resolveOperatorSet, 0).readsClock,
      ),
    [rows, candidates, fields, resolveOperatorSet],
  );
  const now = useFilterClock(readsClock);
  return useMemo(
    () =>
      candidates === null
        ? null
        : new Map(
            candidates.map(([id, f]) => [
              id,
              countRows(f, rows, fields, resolveOperatorSet, now),
            ]),
          ),
    [candidates, rows, fields, resolveOperatorSet, now],
  );
}
