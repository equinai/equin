import { type ReactNode } from "react";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { gridFullRowClass } from "@plugins/primitives/plugins/css/plugins/grid/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import { OutsideFocusGroup } from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import { dataPart } from "@plugins/primitives/plugins/data-view/core";
import {
  rowStopElementProps,
  useDataViewRowStop,
} from "@plugins/primitives/plugins/data-view/web";
import type { DataCardActions } from "./data-card";

export interface OpenCardProps {
  /** Stamped as `data-row-key` on the tile; the summary line's key in the
   *  DataView's focus walk (the same stop the closed card was). */
  rowKey: string;
  /** The summary line's activation: closing the card. */
  onClose: Activation;
  /** The selected ring, as on the closed card. */
  selected?: boolean;
  /** Drawn as hovered whatever the pointer does (another surface hovers it). */
  hovered?: boolean;
  onHoverChange?: (hovered: boolean) => void;
  /** The row reads as inactive (`RowTone` `"muted"`): the summary is veiled. */
  dimmed?: boolean;
  /** The summary's mark: the lead's cell, else the cover as a thumbnail. */
  leading?: ReactNode;
  /** The summary's text — the gallery's `<CardMeta omitTokens>`. */
  head: ReactNode;
  /** The summary's tokens line — the gallery's `<CardTokens>`, at its end. */
  tokens?: ReactNode;
  /** The card's item actions, every arm in the summary's cluster (an open
   *  tile has no cover to hold the primary). */
  actions?: DataCardActions;
  /** The surface's `detail(row, controls)`, drawn under the summary. */
  detail: ReactNode;
}

/**
 * A gallery card opened in place (`GalleryViewOptions.detail`): ONE raised
 * tile across the grid's whole width, in the card's place in the flow
 * (`gridFullRowClass`; a windowed grid draws it as a line of its own). On top
 * a one-line summary of the record — its mark, the card's title and subtitle,
 * its tokens, its item actions — which is the card's focus stop and closes
 * it; under a hairline, the surface's detail, outside the cards' focus walk.
 * The surface supplies only the detail: the record itself is drawn from the
 * same fields, actions and selection as the card, so opening never drops an
 * affordance the surface declared.
 */
export function OpenCard({
  rowKey,
  onClose,
  selected,
  hovered,
  onHoverChange,
  dimmed,
  leading,
  head,
  tokens,
  actions,
  detail,
}: OpenCardProps): ReactNode {
  const rowStop = useDataViewRowStop(rowKey, onClose);
  const atRest = [actions?.atRest, actions?.primaryAtRest].filter(
    (a) => a != null,
  );
  const revealed = [actions?.revealed, actions?.primaryRevealed].filter(
    (a) => a != null,
  );
  return (
    <Surface
      level="raised"
      data-row-key={rowKey}
      {...dataPart("dv.card-open")}
      {...(onHoverChange === undefined
        ? {}
        : {
            onPointerEnter: () => onHoverChange(true),
            onPointerLeave: () => onHoverChange(false),
          })}
      className={cn(
        gridFullRowClass(),
        "transition-colors hover:border-primary/45",
        hovered && "border-primary/45",
        selected && "state-ring outline-primary",
      )}
    >
      <Inset
        y="md"
        aria-expanded
        {...rowStopElementProps(rowStop)}
        {...dataPart("dv.card-open-summary")}
        className={cn(
          rowActionsAnchor,
          "px-card-open-summary cursor-pointer",
          dimmed && "opacity-60 hover:opacity-100",
        )}
      >
        <Stack direction="row" align="center" gap="md">
          {leading != null ? (
            <span className={rigidClass()}>{leading}</span>
          ) : null}
          <Fill>{head}</Fill>
          {tokens != null ? (
            <span className={rigidClass()}>{tokens}</span>
          ) : null}
          {revealed.length > 0 ? (
            <RowActions pin={null}>{revealed}</RowActions>
          ) : null}
          {atRest.length > 0 ? (
            <RowActions pin={null} alwaysVisible>
              {atRest}
            </RowActions>
          ) : null}
        </Stack>
      </Inset>
      <div
        className="p-card-detail border-t border-border/60"
        {...dataPart("dv.card-open-detail")}
      >
        <OutsideFocusGroup>{detail}</OutsideFocusGroup>
      </div>
    </Surface>
  );
}
