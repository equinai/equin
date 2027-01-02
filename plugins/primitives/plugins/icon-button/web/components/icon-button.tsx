import {
  Placed,
  pct,
} from "@plugins/primitives/plugins/css/plugins/coords/web";
import {
  Button,
  cn,
  DropdownMenuItem,
  type ButtonVariant,
  type DensityControlled,
  isPressableVariant,
  type PressableVariant,
  type PressedLook,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { ComponentProps, ReactNode } from "react";
import { Kbd } from "@plugins/primitives/plugins/overlay/plugins/tooltip/web";
import { formatShortcutLabel } from "@plugins/primitives/plugins/shortcuts/web";
import { useActionForm } from "@plugins/primitives/plugins/action-presentation/plugins/action-form/web";
import {
  PanelActionRow,
  renderActionGlyph,
  type ActionGlyph,
} from "@plugins/primitives/plugins/action-presentation/web";
import { usePrimaryActionLook } from "./primary-action-look";

/**
 * A toggle icon button's state is `pressed` (never `aria-pressed`): it sets the
 * attribute, draws the Button's pressed look (the palette's pressed trio) and
 * the glyph's active form. Only a variant that can draw it takes it, as on
 * `Button`; the default `ghost` does.
 */
type IconButtonPressable =
  | {
      variant?: PressableVariant;
      /** On / open / picked: `aria-pressed`, the pressed look and the active glyph. */
      pressed?: boolean;
      /** Which pressed look: `shown` (default, neutral — a panel or mode is
       *  open) or `marked` (the accent — a state set on a thing). See ui-kit
       *  `PressedLook`. */
      pressedLook?: PressedLook;
    }
  | {
      variant: Exclude<ButtonVariant, PressableVariant>;
      pressed?: never;
      pressedLook?: never;
    };

export type IconButtonProps = IconButtonOwnProps & IconButtonPressable;

/** IconButton's props without `K`, each pressable arm kept apart (see
 *  ui-kit's `ButtonPropsWithout`). */
export type IconButtonPropsWithout<K extends PropertyKey> =
  IconButtonProps extends infer P
    ? P extends unknown
      ? Omit<P, K>
      : never
    : never;

export interface IconButtonOwnProps
  extends
    Omit<
      ComponentProps<typeof Button>,
      "children" | "size" | "variant" | "pressed" | "pressedLook"
    >,
    DensityControlled {
  /**
   * The glyph: an icon as data, or a live glyph the action draws itself
   * (moving equalizer bars) — drawn as given in both forms, so an action whose
   * glyph is not a named icon keeps its row form.
   */
  icon: ActionGlyph;
  /**
   * Draw the icon in its active form (the theme's active fill) without being
   * a toggle: a pinned row, a current item. An on toggle is `pressed`, which
   * draws this too. An `IconRef` only.
   */
  active?: boolean;
  /**
   * A count or status pill that belongs to the action (an unread badge): it
   * hangs off the glyph's top-right corner in full form and follows the label
   * in row form — the button draws it, so it moves with the action instead of
   * floating where a caller's wrapper put it.
   */
  badge?: ReactNode;
  /**
   * Animate the glyph: `spin` while the action runs (a refresh), `pulse` while a
   * mode is live (listening). Full-form only — INERT in row form.
   */
  motion?: "spin" | "pulse";
  /**
   * The glyph's size inside the (density-sized) box. `control` (the default)
   * is the density's own icon size; `small` draws a 14px glyph in the same box
   * — a secondary action beside full-size ones, at the same height. Full-form
   * only — INERT in row form.
   */
  glyph?: "control" | "small";
  /** The action's name: the aria-label + tooltip at full size, the visible row text in row form. */
  label: string;
  /**
   * Overrides the label as the tooltip. Full-form only — INERT in row form
   * (the label is already visible text there), as is `tooltipSide`.
   */
  tooltip?: ReactNode;
  shortcut?: string;
  /**
   * The action is one the user repeats (a step, an undo): in row form the `⋯`
   * panel stays open after it. Every other action closes the panel. Row-form
   * only — INERT at full size and as a menu item.
   */
  repeats?: boolean;
}

/**
 * The ladder rungs this widget can render itself as: a labelled row (a bar's
 * overflow panel) and a menu item (a context menu, `MenuItemForm`). Module
 * scope, not an inline literal, purely for the reader: it is the one thing
 * `IconButton` says about itself to a region, and it says it once. `useActionForm` keys its declaration on
 * the ladder's VALUE, so an inline literal would behave identically.
 *
 * Deliberately NOT `"compact"`: an icon button is already an icon-only square,
 * so it has no narrower form of itself to offer — below full it either stays as
 * it is or becomes a labelled row.
 */
const ICON_BUTTON_LADDER = { shrinksTo: ["row", "menu-item"] } as const;

/**
 * The round primary action's paint, every part a theme token: fill and glyph
 * (`primaryAction` / `primaryActionForeground`, color palette), shadow
 * (`shadow-primary-action`, shadow group), box, edge and glyph size
 * (`primaryActionSize` / `primaryActionBorder` / `primaryActionIcon`, density).
 * Defaults draw the accent disc it always was: `bg-primary`, `shadow-cover`,
 * the `lg` icon control's square and glyph, 1px edge.
 */
const PRIMARY_ACTION_LOOK =
  "rounded-full bg-primary-action text-primary-action-foreground [a]:hover:bg-primary-action/80 shadow-cast-primary-action control-icon-primary-action border-edge-primary-action [&_svg:not([class*='size-'])]:size-primary-action-icon";

/**
 * `IconButton` IS the generic `{ icon, label, onClick }` action shape, so it is
 * the one widget for which "a labelled row" is a lossless smaller form of
 * itself — and therefore the one that declares the `"row"` rung. When a bar runs
 * out of room and relocates it behind a `⋯`, the same action renders as that
 * row. The full-form-only dials — `className`, `tooltip`, `tooltipSide` — are
 * INERT in that form; `variant="destructive"` carries over as a destructive row.
 */
export function IconButton({
  icon,
  active: activeProp,
  pressed,
  pressedLook,
  motion,
  glyph = "control",
  label,
  tooltip,
  shortcut,
  badge,
  repeats,
  variant = "ghost",
  className,
  ...props
}: IconButtonProps) {
  // A pressed toggle's glyph is in its active form, as a pinned row's is.
  const active = activeProp === true || pressed === true;
  // Inside a view's primary-action slot the slot owns the full form's look:
  // the round, filled, raised button (`PrimaryActionLook`), whatever variant
  // was asked. The row and menu-item forms keep the asked variant.
  const primaryLook = usePrimaryActionLook();
  // Unconditional (hook order): declare the ladder and read the region's
  // answer, then one branch on it. With no bar above — every ordinary call site
  // — this is a constant `"full"` and the declaration is a no-op.
  const form = useActionForm(ICON_BUTTON_LADDER);
  if (form === "menu-item") {
    // One of a menu's items: the label is its text, a destructive button is a
    // destructive item, and choosing it runs the click and closes the menu.
    const { onClick, disabled } = props;
    return (
      <DropdownMenuItem
        variant={variant === "destructive" ? "destructive" : "default"}
        disabled={disabled ?? false}
        // The button's handler, handed the item's click: the item is a
        // `<div role="menuitem">`, not a `<button>` — the same click, on the
        // element that stands for the button here.
        onClick={
          onClick === undefined
            ? undefined
            : (e) => onClick(e as unknown as Parameters<typeof onClick>[0])
        }
        shortcut={
          shortcut === undefined ? undefined : formatShortcutLabel(shortcut)
        }
      >
        {renderActionGlyph(icon, { active })}
        {label}
        {badge}
      </DropdownMenuItem>
    );
  }
  if (form === "row") {
    // Everything but the full-form-only dials rides along, so an IconButton
    // that is something's trigger (`render={<IconButton …/>}` on a menu) keeps
    // its ref, aria-* and handlers — and so still opens its menu — as a row.
    const {
      style: _style,
      type: _type,
      render: _render,
      nativeButton: _nativeButton,
      tooltipSide: _tooltipSide,
      tooltipAlign: _tooltipAlign,
      shape: _shape,
      aspect: _aspect,
      loading: _loading,
      ...rowProps
    } = props;
    return (
      <PanelActionRow
        {...rowProps}
        aria-pressed={pressed}
        icon={icon}
        active={active}
        label={label}
        shortcut={shortcut}
        detail={badge}
        repeats={repeats}
        variant={variant === "destructive" ? "destructive" : "default"}
      />
    );
  }

  // An icon button NEVER sizes itself — `aspect="icon"` makes Button derive its
  // square box from the ambient control density, which the containing row/slot
  // owns (via `ControlSizeProvider` or a slot's `controlSize` config). This makes
  // a single button physically unable to desync from its neighbors.
  const content = shortcut ? (
    <>
      {tooltip ?? label}
      <Kbd>{formatShortcutLabel(shortcut)}</Kbd>
    </>
  ) : (
    (tooltip ?? label)
  );

  if (primaryLook && pressed === true) {
    // No flaw: a primary action is drawn by the slot it sits in, which the
    // button's own props cannot see. The view's one primary action is an
    // action (Play), never an on/off toggle.
    throw new Error(
      `IconButton "${label}" is pressed inside a PrimaryActionLook: the primary action is an action, not a toggle`,
    );
  }
  const button = (
    <Button
      {...(primaryLook
        ? { variant: "default" as const }
        : isPressableVariant(variant)
          ? { variant, pressed, pressedLook }
          : { variant })}
      aspect="icon"
      aria-label={label}
      tooltip={content}
      className={cn(primaryLook && PRIMARY_ACTION_LOOK, className)}
      {...props}
    >
      {renderActionGlyph(icon, {
        active,
        className: cn(
          motion === "spin" && "animate-spin",
          motion === "pulse" && "animate-pulse",
          glyph === "small" && "size-3.5",
        ),
      })}
    </Button>
  );
  if (badge === undefined || badge === null || badge === false) return button;
  return (
    <span className="relative inline-block">
      {button}
      {/* Hangs off the glyph's top-right corner rather than covering it: its
          top-left sits 2/32 down and 17/32 across the button, as a fraction so
          it lands the same at every control height. */}
      <Placed
        x={{ start: pct(17 / 32) }}
        y={{ start: pct(2 / 32) }}
        layer="raised"
        decorative
      >
        {badge}
      </Placed>
    </span>
  );
}
