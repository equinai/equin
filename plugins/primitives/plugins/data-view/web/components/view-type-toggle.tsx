import type { ReactNode } from "react";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { ControlSizeProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { IconRef } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { DataViewSlots } from "../slots";
import { useDataViewControls } from "./controls/controls-context";

/** One layout the toggle offers: a view type, named and drawn by its own
 *  contribution (`title`, `icon`) unless the surface calls it otherwise
 *  (Image Studio's masonry is its "Grid"). */
export interface DataViewTypeOption {
  type: string;
  label?: string;
  icon?: IconRef;
}

/**
 * The active view's LAYOUT as one segmented icon control — "☰ ▦": a pick
 * rewrites the view's own type (merge-written, so its sort, filter, grouping
 * and options stay), so every view keeps the layout it was last shown in. Not
 * a view switcher: the views stay where they are (a sidebar, the strip); this
 * changes how the one on screen is drawn.
 *
 * Placed by the surface among its toolbar `actions` (they render inside the
 * controls context it reads), typically with `switcherForm="none"` when the
 * views are listed elsewhere. Each option is named by its tooltip. While the
 * active view's type is none of the options, no segment is selected. A type
 * no view-type contribution declares, or one the active view's source does
 * not offer (the surface's `views`), throws.
 */
export function DataViewTypeToggle({
  options,
  label = "Layout",
}: {
  options: readonly DataViewTypeOption[];
  /** The control's accessible name; default "Layout". */
  label?: string;
}): ReactNode {
  const { viewModel } = useDataViewControls();
  const viewTypes = DataViewSlots.View.useContributions();
  const active = viewModel.instances.find(
    (i) => i.instance.id === viewModel.activeId,
  );
  if (active === undefined) return null;
  // The one type gate (view-core's `usableTypes`, through the settings
  // picker's registry): a view never switches into a type its source could
  // not have been given.
  const usable = viewModel.actions.variantsFor(active.instance.id);
  const segments = options.map((o) => {
    if (!usable.has(o.type)) {
      throw new Error(
        `DataViewTypeToggle: view "${active.instance.id}" cannot take type "${o.type}" (its source offers ${[...usable.keys()].join(", ")})`,
      );
    }
    const declared = viewTypes.find((c) => c.type === o.type);
    if (declared === undefined) {
      throw new Error(
        `DataViewTypeToggle: no view type "${o.type}" is contributed (${viewTypes.map((c) => c.type).join(", ")})`,
      );
    }
    return {
      id: o.type,
      tooltip: o.label ?? declared.title,
      icon: <Icon icon={o.icon ?? declared.icon} />,
    };
  });
  const type = active.instance.type;
  const value = options.some((o) => o.type === type) ? type : null;
  // Two glyphs in one track as tall as the toolbar's other controls — the
  // track's compact (xs) segments.
  return (
    <ControlSizeProvider size="xs">
      <SegmentedControl<string>
        label={label}
        variant="track"
        value={value}
        onChange={(next) =>
          viewModel.actions.updateView(
            active.instance.id,
            { type: next },
            { merge: true },
          )
        }
        options={segments}
      />
    </ControlSizeProvider>
  );
}
