import { useState, type RefObject } from "react";
import { useEventCallback } from "@plugins/primitives/plugins/latest-ref/web";
import {
  visibleSections,
  type DataViewRenderProps,
  type DataViewRowEntry,
  type DataViewSection,
  type DataViewSectionPaging,
} from "@plugins/primitives/plugins/data-view/core";
import {
  PLAIN_GESTURE,
  type Activation,
} from "@plugins/primitives/plugins/link-gesture/core";
import { runStopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { revealElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import type {
  ListStep,
  ListStepResult,
  ListStepper,
} from "@plugins/primitives/plugins/data-view/plugins/list/core";
import { usePublishListStep } from "./list-stepper";

/**
 * The rows a reader steps through, in the order drawn: a collapsed section's
 * rows are not drawn, nor those of a section under a collapsed one. Rows
 * attached under another row (`entry.children`) are not stepped to: they are
 * the parent's, opened from it. A fold row is no row to step to — but while
 * it is open (`foldOpen`: the list's own answer, the expand map or the
 * selection's reveal) its members are drawn under it, and are stepped
 * through in place: Done on a bundle's thread opens the bundle's next one.
 *
 * With `membersOf` (the list's `members`) a row is no row to step to either:
 * its members — what `membersOf` gives, the open row's — are stepped
 * through in its place, as an open fold row's.
 *
 * A row placed in several sections (a multi-valued group-by) is stepped to
 * once, at its first placement: the selection names the record, so a second
 * stop of it would step back onto the first.
 */
export function stepOrder(
  sections: readonly DataViewSection<unknown>[],
  collapsed: ReadonlySet<string> | undefined,
  foldOpen: (entry: DataViewRowEntry<unknown>) => boolean,
  membersOf?: (
    entry: DataViewRowEntry<unknown>,
  ) => readonly DataViewRowEntry<unknown>[],
  /** A headed fold row's members as drawn open (its value's own read);
   *  `null`: the rows it gathered. */
  foldMembersOf?: (
    entry: DataViewRowEntry<unknown>,
  ) => readonly DataViewRowEntry<unknown>[] | null,
): StepEntry[] {
  const steppedTo = new Set<string>();
  const firstPlacement = (e: DataViewRowEntry<unknown>): boolean => {
    if (e.placement === undefined) return true;
    if (steppedTo.has(e.placement.rowKey)) return false;
    steppedTo.add(e.placement.rowKey);
    return true;
  };
  return visibleSections(sections, collapsed).flatMap((s) => {
    if (s.key !== null && collapsed?.has(s.key) === true) return [];
    const at =
      (fold?: string, member?: true) =>
      (e: DataViewRowEntry<unknown>): StepEntry => ({
        key: e.key,
        ...(e.placement === undefined ? {} : { record: e.placement.rowKey }),
        row: e.row,
        section: s.key,
        ...(s.paging === undefined ? {} : { paging: s.paging }),
        ...(fold === undefined ? {} : { fold }),
        ...(member === undefined ? {} : { member }),
      });
    return s.entries.flatMap((e) =>
      e.foldGroup
        ? foldOpen(e)
          ? (foldMembersOf?.(e) ?? e.children ?? [])
              .filter((m) => !m.foldGroup)
              .map(at(e.key))
          : []
        : !firstPlacement(e)
          ? []
          : membersOf !== undefined
            ? membersOf(e).map(at(e.key, true))
            : [at()(e)],
    );
  });
}

/** One row a reader steps to, with the section it is drawn in. */
export interface StepEntry {
  /** The entry's key — a placement's under a multi-valued group-by. */
  key: string;
  /** A placed entry's record key (what the selection names). */
  record?: string;
  row: unknown;
  section: string | null;
  /** The section's own read, when it pages one (a declared section). */
  paging?: DataViewSectionPaging;
  /** The key of the open fold row — or row with members — it is a member
   *  of, when it is one. */
  fold?: string;
  /** A row's member (the list's `members`): activated by the members'
   *  `rowActivation`, not the rows'. */
  member?: true;
}

/**
 * What a step does: land on a row, or — j on the last loaded row of a
 * section whose own read has more — grow that section first, so the step
 * never skips the rows not loaded yet (the next j lands on the first of
 * them). `null`: nothing to step to.
 */
export type StepPlan =
  | { kind: "row"; target: StepEntry }
  | { kind: "grow"; paging: DataViewSectionPaging }
  | null;

export function stepPlan(
  order: readonly StepEntry[],
  selected: string | undefined,
  delta: 1 | -1,
): StepPlan {
  const at =
    selected === undefined ? -1 : order.findIndex((r) => isAt(r, selected));
  const here = order[at];
  if (delta === 1 && here?.paging?.canGrow === true) {
    const next = order[at + 1];
    if (next === undefined || next.section !== here.section)
      return { kind: "grow", paging: here.paging };
  }
  const target = stepTarget(order, selected, delta);
  return target === null ? null : { kind: "row", target };
}

/**
 * Moving off `selected`, about to leave the list: inside an open fold, its
 * next member, else its previous one; else the step down ({@link stepPlan},
 * growing a paged read), else the step up. `null`: nowhere to go.
 */
export function stepOffPlan(
  order: readonly StepEntry[],
  selected: string | undefined,
): StepPlan {
  const here = order.find((r) => isAt(r, selected));
  if (here === undefined) return null;
  if (here.fold !== undefined) {
    const members = order.filter((r) => r.fold === here.fold);
    const target =
      stepTarget(members, selected, 1) ?? stepTarget(members, selected, -1);
    if (target !== null) return { kind: "row", target };
  }
  return stepPlan(order, selected, 1) ?? stepPlan(order, selected, -1);
}

/** The row `delta` steps from `selected` lands on; `null` at either end (no wrap). */
export function stepTarget<T extends { key: string; record?: string }>(
  order: readonly T[],
  selected: string | undefined,
  delta: 1 | -1,
): T | null {
  const at =
    selected === undefined ? -1 : order.findIndex((r) => isAt(r, selected));
  // Nothing selected (or the selection is not drawn): j takes the first row, k nothing.
  if (at === -1) return delta === 1 ? (order[0] ?? null) : null;
  return order[at + delta] ?? null;
}

/**
 * `ListViewOptions.stepKeys`: j / k run the row activation of the next /
 * previous row as drawn — the same activation a click runs — and bring that
 * row into view inside the list's `root`.
 *
 * The keys belong to the list's region (`root`, shortcuts' `ShortcutRegion`):
 * with two stepping lists on one surface, the one holding focus (else the
 * pointer) steps; a list alone on its surface steps wherever the key lands.
 *
 * Returns the key a windowed section must reveal (`VirtualRows.revealKey`):
 * a row stepped to that its window has not mounted is scrolled to by the
 * window, not found in the DOM. Past a declared section's loaded rows the
 * step grows that section's read ({@link stepPlan}); past a flat paged
 * read's, revealing its tail row is what pages it (the body loads the next
 * page while the tail is on screen).
 *
 * With a `stepper`, the same step is published to the list's surface
 * (`useListStepper`), over the rows of the latest render — except that a
 * selected row not drawn here steps nowhere (`end`): the caller opened it
 * from elsewhere, so this list has no "next" of it.
 */
export function useStepKeys({
  enabled,
  root,
  sections,
  collapsedSections,
  foldOpen,
  selectedRowId,
  rowActivation,
  members,
  foldMembersOf,
  stepper = null,
}: {
  enabled: boolean;
  /** An open headed fold row's members as drawn (its value's own read);
   *  `null`: the rows it gathered. */
  foldMembersOf?: (
    entry: DataViewRowEntry<unknown>,
  ) => readonly DataViewRowEntry<unknown>[] | null;
  /** The list's `members`: the open row's members (`of`) are what is
   *  stepped through, with their own activation. */
  members?: {
    of: (
      entry: DataViewRowEntry<unknown>,
    ) => readonly DataViewRowEntry<unknown>[];
    activation:
      | ((member: unknown) => StopActivation | Activation | undefined)
      | undefined;
  };
  /** Whether a fold row is drawn open (its members then step in place). */
  foldOpen: (entry: DataViewRowEntry<unknown>) => boolean;
  stepper?: ListStepper | null;
  root: RefObject<HTMLElement | null>;
  sections: readonly DataViewSection<unknown>[];
  collapsedSections: ReadonlySet<string> | undefined;
  selectedRowId: string | undefined;
  rowActivation: DataViewRenderProps<unknown>["rowActivation"];
}): string | null {
  if (enabled && members === undefined && rowActivation === undefined)
    throw new Error(
      "data-view list: `stepKeys` needs a row activation — the step runs the row's",
    );
  if (enabled && members !== undefined && members.activation === undefined)
    throw new Error(
      "data-view list: `stepKeys` over `members` needs the members' `rowActivation` — the step runs a member's",
    );
  const [revealKey, setRevealKey] = useState<string | null>(null);
  const order = () =>
    stepOrder(
      sections,
      collapsedSections,
      foldOpen,
      members?.of,
      foldMembersOf,
    );
  const step = (delta: 1 | -1): ListStepResult =>
    run(stepPlan(order(), selectedRowId, delta));
  const run = (plan: StepPlan): ListStepResult => {
    if (plan === null) return "end";
    if (plan.kind === "grow") {
      if (!plan.paging.growing) plan.paging.loadMore();
      return "loading";
    }
    const { target } = plan;
    const act = target.member
      ? members?.activation?.(target.row)
      : rowActivation?.(target.row);
    if (act === undefined) return "end";
    runStopActivation(act, PLAIN_GESTURE);
    setRevealKey(target.key);
    revealElement(
      root.current?.querySelector(`[data-row-key="${CSS.escape(target.key)}"]`),
      { block: "nearest", scope: "nearest" },
    );
    return "stepped";
  };
  // The published step: one identity for the list's life, calling the step
  // of the latest render (its rows, its selection).
  const drawn = () =>
    selectedRowId !== undefined && order().some((r) => isAt(r, selectedRowId));
  const publishedStep = useEventCallback((delta: 1 | -1): ListStepResult =>
    drawn() ? step(delta) : "end",
  );
  const publishedStepOff = useEventCallback((): ListStepResult =>
    drawn() ? run(stepOffPlan(order(), selectedRowId)) : "end",
  );
  const [published] = useState<ListStep>(() => ({
    step: publishedStep,
    stepOff: publishedStepOff,
  }));
  usePublishListStep(enabled ? stepper : null, published);
  useSurfaceShortcuts(
    enabled
      ? [
          {
            id: "data-view.list.step-next",
            keys: "j",
            label: "Next row",
            group: "List",
            region: { root, pointer: true },
            handler: () => step(1),
          },
          {
            id: "data-view.list.step-previous",
            keys: "k",
            label: "Previous row",
            group: "List",
            region: { root, pointer: true },
            handler: () => step(-1),
          },
        ]
      : [],
  );
  return enabled ? revealKey : null;
}

/** Whether a step entry draws the selected row — a placed entry by its
 *  record's key. */
function isAt(
  entry: { key: string; record?: string },
  selected: string | undefined,
): boolean {
  return (entry.record ?? entry.key) === selected;
}
