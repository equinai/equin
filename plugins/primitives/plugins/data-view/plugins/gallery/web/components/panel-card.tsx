import { type ReactNode } from "react";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import {
  rolePickClass,
  rolePickScope,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import { dataPart } from "@plugins/primitives/plugins/data-view/core";
import {
  coverHeldAttr,
  coverHoverGroup,
  rowStopElementProps,
  useDataViewRowStop,
} from "@plugins/primitives/plugins/data-view/web";
import type { DataCardActions } from "./data-card";

export interface PanelCardProps {
  /**
   * How the panel lays its parts out:
   *
   * - `"panel"` (default) — the mark beside the head text, the footer under a
   *   hairline (`card: "panel"`).
   * - `"tile"` — the mark large and centred on top (its type the theme's
   *   `cardMark` pick), the head text under it, the footer at the tile's
   *   foot, everything centred; the tile lifts on hover like a cover
   *   (`coverLift`) instead of tinting its border (`card: "tile"`).
   */
  form?: "panel" | "tile";
  /** Stamped as `data-row-key`, as on every DataView row; its key in the
   *  DataView's focus walk. */
  rowKey: string;
  /** Card click + Enter/Space, a stop of the DataView's focus group. */
  onActivate?: StopActivation | Activation;
  /** Persistent selected highlight: a ring around the panel. */
  selected?: boolean;
  /** Draw the card as hovered whatever the pointer does (another surface
   *  hovers the same row). */
  hovered?: boolean;
  onHoverChange?: (hovered: boolean) => void;
  /** The row reads as inactive (`RowTone` `"muted"`): the panel is veiled. */
  dimmed?: boolean;
  /** The leading field's cell (the mark), drawn before the text. */
  leading?: ReactNode;
  /** The card's head text — the gallery's `<CardMeta omitTokens>`. */
  head: ReactNode;
  /** The footer — the gallery's `<CardTokens>`; absent = no footer. */
  footer?: ReactNode;
  /** The card opens in place on activation (`GalleryViewOptions.detail`):
   *  it carries `aria-expanded` (`false` — an open card is drawn as
   *  `OpenCard`). Absent: the card opens nothing. */
  expanded?: boolean;
  /** The cluster arms only: a panel has no primary slot. */
  actions?: Pick<DataCardActions, "atRest" | "revealed">;
}

/**
 * The gallery's `card: "panel"` and `card: "tile"` shapes (`GalleryViewOptions`): a raised panel
 * with no picture. Head: the leading cell (the mark) beside the card text (the
 * title line with its indicators at the far end, then the subtitle); footer:
 * the tokens line under a hairline. The item-action cluster pins to the
 * panel's top-right corner, revealed on hover over the head's trailing end —
 * the same arms and reveal as the cover card's. As a tile (`form="tile"`)
 * the same parts stand in one centred column: the mark, the text, the footer.
 */
export function PanelCard({
  form = "panel",
  rowKey,
  onActivate,
  selected,
  hovered,
  onHoverChange,
  dimmed,
  leading,
  head,
  footer,
  actions,
  expanded,
}: PanelCardProps): ReactNode {
  const rowStop = useDataViewRowStop(rowKey, onActivate);
  const activates = rowStop !== null;
  const tile = form === "tile";
  const cluster = actions?.atRest != null || actions?.revealed != null;
  const hoverHandlers =
    onHoverChange === undefined
      ? {}
      : {
          onPointerEnter: () => onHoverChange(true),
          onPointerLeave: () => onHoverChange(false),
        };
  const clusterNode = cluster ? (
    <Pin to="top-right" offset="sm" {...dataPart("dv.cover-actions")}>
      <Stack direction="row" gap="2xs" align="center">
        {actions?.revealed != null ? (
          <RowActions pin={null} chrome="float">
            {actions.revealed}
          </RowActions>
        ) : null}
        {actions?.atRest != null ? (
          <RowActions pin={null} alwaysVisible chrome="float">
            {actions.atRest}
          </RowActions>
        ) : null}
      </Stack>
    </Pin>
  ) : null;
  if (tile) {
    // The hover group and the row's stop sit on a box that never moves; the
    // panel inside lifts on its hover (`coverLift`, motion-safe — the grid
    // band reserves that room), as a cover lifts inside its card, so a
    // pointer at the tile's foot never loses the hover it lifted it with.
    return (
      <div
        data-row-key={rowKey}
        {...dataPart("dv.card")}
        {...rowStopElementProps(rowStop)}
        aria-expanded={expanded}
        {...{ [coverHeldAttr]: hovered === true ? "true" : undefined }}
        {...hoverHandlers}
        className={cn(coverHoverGroup, activates && "cursor-pointer")}
      >
        <Surface
          level="raised"
          className={cn(
            rowActionsAnchor,
            "h-full transition-[translate]",
            "motion-safe:group-hover/cover:translate-cover-lift motion-safe:group-data-[cover-held=true]/cover:translate-cover-lift",
            selected && "state-ring outline-primary",
            dimmed && "opacity-60 hover:opacity-100",
          )}
        >
          <Inset pad="md" className="h-full">
            <Stack gap="xs" className="h-full text-center">
              {leading != null ? (
                // One line, centred: a mark too wide for the tile is cut at
                // its end, never wrapped onto more lines (every tile keeps
                // its height) nor spilled past the tile.
                <Clip
                  axis="x"
                  className={cn(
                    "whitespace-nowrap",
                    rolePickClass(DATA_VIEW_PICKS.cardMark.fallback),
                  )}
                  style={rolePickScope(DATA_VIEW_PICKS.cardMark)}
                  {...dataPart("dv.card-mark")}
                >
                  {leading}
                </Clip>
              ) : null}
              {/* The text takes the tile's slack, so the footer sits at its
                  foot whatever this row's text holds. */}
              <Fill axis="y">{head}</Fill>
              {footer ?? null}
            </Stack>
          </Inset>
          {clusterNode}
        </Surface>
      </div>
    );
  }
  return (
    <Surface
      level="raised"
      data-row-key={rowKey}
      {...dataPart("dv.card")}
      {...rowStopElementProps(rowStop)}
      aria-expanded={expanded}
      {...hoverHandlers}
      className={cn(
        rowActionsAnchor,
        "transition-colors hover:border-primary/45",
        hovered && "border-primary/45",
        selected && "state-ring outline-primary",
        dimmed && "opacity-60 hover:opacity-100",
        activates && "cursor-pointer",
      )}
    >
      <Inset pad="md">
        <Stack direction="row" align="center" gap="md">
          {leading != null ? (
            <span className={rigidClass()}>{leading}</span>
          ) : null}
          <Fill>{head}</Fill>
        </Stack>
      </Inset>
      {footer != null ? (
        <Inset x="md" y="sm" className="border-t border-border/60">
          {footer}
        </Inset>
      ) : null}
      {clusterNode}
    </Surface>
  );
}
