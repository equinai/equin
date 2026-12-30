import type { ReactNode } from "react";
import type {
  ToolbarArrangement,
  ToolbarParts,
} from "@plugins/primitives/plugins/data-view/core";
import { PillsToolbar } from "@plugins/primitives/plugins/data-view/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";

/** Below this, the pickers and the count with its toggle no longer share a line. */
const ONE_LINE_MIN_PX = 640;

/**
 * The band over a page's list (the mockup's `.dv-bar`): what shapes the list
 * (Group by, Sort, Filter, …) from its start, the count, the actions and the
 * list / grid toggle at its end. The page's own heading stands above the band,
 * which pins alone. On a narrow page its end goes on a line under its start,
 * so every control stays in sight at every width.
 */
function PageToolbar({
  controls,
  tally,
  actions,
  quickFilters,
  ...parts
}: ToolbarParts): ReactNode {
  const [measure, narrow] = useElementSize(
    (s) => s.width > 0 && s.width < ONE_LINE_MIN_PX,
  );
  const pickers = <Cluster gap="xsm">{controls}</Cluster>;
  return (
    <div ref={measure}>
      {narrow ? (
        <PillsToolbar
          {...parts}
          title={pickers}
          controls={null}
          tally={null}
          actions={null}
          quickFilters={
            <Cluster gap="xsm">
              {quickFilters}
              {tally}
              {/* eslint-disable-next-line row-actions/no-raw-actions-slot -- surface-level toolbar actions, one per DataView, not a per-row cluster */}
              {actions}
            </Cluster>
          }
        />
      ) : (
        <PillsToolbar
          {...parts}
          title={pickers}
          controls={null}
          tally={tally}
          actions={actions}
          quickFilters={quickFilters}
        />
      )}
    </div>
  );
}

/** The song views' toolbar arrangement (`<DataView toolbar>`). */
export const pageToolbar: ToolbarArrangement = {
  id: "jukebox-page",
  forms: { search: "filled", controls: "ghost", creators: "labelled" },
  // Drawn under the page's heading: never the surface's top bar.
  topBar: false,
  // It has a narrow form of its own, a phone's too.
  narrow: "own",
  phone: "own",
  component: PageToolbar,
};
