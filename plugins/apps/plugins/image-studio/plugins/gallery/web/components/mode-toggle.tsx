import type { ReactNode } from "react";
import {
  DataViewTypeToggle,
  type DataViewTypeOption,
} from "@plugins/primitives/plugins/data-view/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { IMAGE_FEED_TYPE } from "./feed-view";

/** The mockup's `.modes`: masonry is this app's "Grid". */
const MODES: readonly DataViewTypeOption[] = [
  { type: "masonry", label: "Grid", icon: symbol("grid-view") },
  { type: IMAGE_FEED_TYPE, label: "Feed", icon: symbol("view-agenda") },
];

/**
 * Grid / Feed for the view on screen: switches the active view's own type
 * (merge-written, so its sort, grouping and zoom stay) — every view keeps the
 * mode it was last shown in.
 */
export function ModeToggle(): ReactNode {
  return <DataViewTypeToggle options={MODES} />;
}
