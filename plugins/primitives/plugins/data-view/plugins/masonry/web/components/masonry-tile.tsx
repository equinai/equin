import type { CSSProperties, ReactNode } from "react";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Layer } from "@plugins/primitives/plugins/css/plugins/layer/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import type { StopActivation } from "@plugins/primitives/plugins/dom/plugins/focus-group/core";
import {
  coverHeldAttr,
  coverHoverGroup,
  coverRevealClass,
  rowStopElementProps,
  useDataViewRowStop,
} from "@plugins/primitives/plugins/data-view/web";
import { dataPart } from "@plugins/primitives/plugins/data-view/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import type { MasonryStage } from "../../core";

/** The cover tokens' insets, as `Pin` insets (the gallery card's). */
const CHIP_INSET = `var(${dataViewGroup.vars.coverChipInset})`;
const PRIMARY_INSET_LEN = `var(${dataViewGroup.vars.coverPrimaryInset})`;
const CHIP_TOP_LEFT: CSSProperties = { top: CHIP_INSET, left: CHIP_INSET };
const CHIP_TOP_RIGHT: CSSProperties = { top: CHIP_INSET, right: CHIP_INSET };
const CAPTION_INSET: CSSProperties = {
  left: CHIP_INSET,
  right: CHIP_INSET,
  bottom: CHIP_INSET,
};
const PRIMARY_INSET: CSSProperties = {
  bottom: PRIMARY_INSET_LEN,
  right: PRIMARY_INSET_LEN,
};

/** A tile's item actions, already split by the zone rule (the gallery card's arms). */
export interface MasonryTileActions {
  atRest?: ReactNode;
  revealed?: ReactNode;
  primaryAtRest?: ReactNode;
  primaryRevealed?: ReactNode;
}

export interface MasonryTileProps {
  rowKey: string;
  /** The tile's box in its band, px. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Its corners, px. */
  radius: number;
  stage: MasonryStage;
  onActivate?: StopActivation | Activation;
  selected: boolean;
  hovered: boolean;
  onHoverChange?: (hovered: boolean) => void;
  dimmed: boolean;
  /** The picture, filling the tile (the cover frame, or a host's tile). */
  picture: ReactNode;
  /** Written on the picture's foot on hover (`full` only). */
  caption?: ReactNode;
  /** A corner mark, top-left (`full` and `dense`). */
  badge?: ReactNode;
  actions: MasonryTileActions;
}

/**
 * One masonry tile: a box placed by the layout's numbers, its picture filling
 * it, and its chrome over the picture — by stage:
 *
 * - `full`: the caption over a scrim at the foot and the badge, on hover (at
 *   rest on touch: a full-stage tile on a phone has room for its words);
 *   the actions top-right (resting ones always) and the primary bottom-right;
 * - `dense`: the actions only;
 * - `sheet`: nothing at rest — a contact sheet is pictures alone; its
 *   actions (resting ones too) show on hover / focus / long-press only. The
 *   tile still activates, rings when selected and carries its row key.
 *
 * The placed box carries `data-row-key` (what the body measures); the
 * activating box inside it is the hover group the chrome reveals with, and
 * the tile's stop of the view's focus group (keyed by `rowKey`).
 */
export function MasonryTile({
  rowKey,
  left,
  top,
  width,
  height,
  radius,
  stage,
  onActivate,
  selected,
  hovered,
  onHoverChange,
  dimmed,
  picture,
  caption,
  badge,
  actions,
}: MasonryTileProps): ReactNode {
  const rowStop = useDataViewRowStop(rowKey, onActivate);
  const activates = rowStop !== null;
  const chrome = stage !== "sheet";
  // A contact sheet draws nothing at rest: every action is revealed (on
  // hover, focus, or the touch long-press), never dropped.
  const arms: MasonryTileActions = chrome
    ? actions
    : {
        // One revealed cluster, the primary in it: on touch the cluster is
        // the long-press menu, so every action stays reachable there.
        revealed: joined(
          joined(actions.revealed, actions.atRest),
          joined(actions.primaryRevealed, actions.primaryAtRest),
        ),
      };
  const { atRest, revealed, primaryAtRest, primaryRevealed } = arms;
  const cluster = atRest != null || revealed != null;
  const primary = primaryAtRest != null || primaryRevealed != null;
  const corners: CSSProperties = { borderRadius: radius };
  return (
    <Placed
      x={{ start: left, size: width }}
      y={{ start: top, size: height }}
      data-row-key={rowKey}
      {...dataPart("dv.masonry-tile")}
    >
      <div
        {...rowStopElementProps(rowStop)}
        {...{ [coverHeldAttr]: hovered ? "true" : undefined }}
        {...(onHoverChange === undefined
          ? {}
          : {
              onPointerEnter: () => onHoverChange(true),
              onPointerLeave: () => onHoverChange(false),
            })}
        style={corners}
        className={cn(
          rowActionsAnchor,
          coverHoverGroup,
          "size-full bg-cover-fill",
          activates && "cursor-pointer",
          selected && "state-ring outline-primary",
        )}
      >
        {picture}
        {dimmed ? (
          <Layer
            decorative
            style={corners}
            className="bg-background/50 transition-opacity group-hover/cover:opacity-0 group-data-[cover-held=true]/cover:opacity-0"
          />
        ) : null}
        {stage === "full" && caption ? (
          <>
            <Layer
              decorative
              style={corners}
              className={cn("bg-cover-scrim", coverRevealClass)}
              {...dataPart("dv.cover-scrim")}
            />
            <Pin
              to="bottom-left"
              style={CAPTION_INSET}
              decorative
              className={coverRevealClass}
            >
              {caption}
            </Pin>
          </>
        ) : null}
        {chrome && badge ? (
          <Pin to="top-left" style={CHIP_TOP_LEFT}>
            {badge}
          </Pin>
        ) : null}
        {cluster ? (
          <Pin
            to="top-right"
            style={CHIP_TOP_RIGHT}
            {...dataPart("dv.cover-actions")}
          >
            <Stack direction="row" gap="2xs" align="center">
              {revealed != null ? (
                <RowActions pin={null} chrome="float">
                  {revealed}
                </RowActions>
              ) : null}
              {atRest != null ? (
                <RowActions pin={null} alwaysVisible chrome="float">
                  {atRest}
                </RowActions>
              ) : null}
            </Stack>
          </Pin>
        ) : null}
        {primary ? (
          <Pin
            to="bottom-right"
            style={PRIMARY_INSET}
            {...dataPart("dv.cover-primary")}
          >
            {primaryAtRest != null ? (
              <RowActions pin={null} alwaysVisible>
                {primaryAtRest}
              </RowActions>
            ) : null}
            {primaryRevealed != null ? (
              <RowActions pin={null} onTouch="show">
                {primaryRevealed}
              </RowActions>
            ) : null}
          </Pin>
        ) : null}
      </div>
    </Placed>
  );
}

/** Two action arms drawn as one (a contact sheet reveals both together). */
function joined(a: ReactNode, b: ReactNode): ReactNode {
  if (a == null) return b;
  if (b == null) return a;
  return (
    <>
      {a}
      {b}
    </>
  );
}
