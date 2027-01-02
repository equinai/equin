import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { useEffect, useRef, useState } from "react";

import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/lib/utils";
import {
  WithTooltip,
  hasTooltip,
  type Tooltipped,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/tooltip";
import {
  useControlSize,
  textSizeFor,
  iconSizeFor,
  buttonTextClassFor,
  type ControlSize,
  type DensityControlled,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/control-size";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const refreshIcon = symbol("refresh");

/** Fades in from its first frame, as `<Loading>` does. */
const spinnerClass = "animate-spin transition-opacity starting:opacity-0";

// The class walk reports a `cva` table at the call, so this covers the whole
// table: its only raw radii are the `rounded-[min(var(--radius-md),Npx)]`
// clamps on the xs / sm / inline sizes, which cap a small control's corner
// whatever the Shape preset says (the same clamp `select.tsx` documents).
// eslint-disable-next-line radius/no-adhoc-radius -- intentional min() clamps pin the small sizes' corners below the Shape preset's radius
const buttonVariants = cva(
  "group/button focus-ring inline-flex shrink-0 items-center justify-center rounded-control border border-transparent bg-clip-padding font-control whitespace-nowrap transition-[color,background-color,border-color,outline-color,box-shadow,opacity,translate,scale,transform] select-none active:not-aria-[haspopup]:translate-y-px [&:disabled]:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:inset-ring-2 aria-invalid:inset-ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:inset-ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // The filled look's label wears the type-scale's filled control
        // weight (`font-control-filled`, default = every button's control
        // weight), so a theme sets heavier filled buttons alone.
        default:
          "bg-primary text-primary-foreground tones-on-primary font-control-filled [a]:hover:bg-primary/80",
        // Its hairline and fill are the palette's `outlineBorder` /
        // `outlineFill` — defaults `border` + the canvas in light mode, `input`
        // + `input` at 30% in dark mode, exactly the pairs it always wore — so a
        // theme restyles every outlined control (and every segment of an
        // outlined ButtonGroup: the seam between two segments is their shared
        // hairline) at once. Its hover is the palette's `outlineHover` /
        // `outlineHoverForeground` (defaults `muted` in light mode, `input` at
        // 50% in dark, + `foreground`), so a theme whose fill already is its
        // muted tone can still step the hover visibly off it.
        outline:
          "border-outline-border bg-outline-fill hover:bg-outline-hover hover:text-outline-hover-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        // Ghost is the ONE transparent variant — it has no background of its
        // own, so its hover tone belongs to the surface it was dropped into, not
        // to the page canvas. `bg-hover-fill` follows `--hover-fill`, which every
        // surface co-publishes (see `SURFACE_LEVELS` / the app-shell sidebar);
        // it defaults to `--muted`, so on the canvas this is byte-identical to
        // the `bg-muted` it replaces. The former `dark:hover:bg-muted/50` is
        // deliberately gone: that half-strength dark hover made ghost the only
        // control that highlighted weaker than the menu items and sidebar rows
        // beside it — the same inconsistency this token exists to remove.
        // The other variants paint their own background, so their hover is
        // relative to THEMSELVES and correctly stays a fixed token.
        ghost:
          "hover:bg-hover-fill hover:text-foreground aria-expanded:bg-hover-fill aria-expanded:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        // The OPTIONAL affordance — attach, add, point at: something the user
        // may do beside the main action, so it sits quieter than `outline`. No
        // fill, a dashed hairline and a muted label, all brought to full
        // strength on hover (and while its popover is open).
        dashed:
          "border-dashed border-muted-foreground/40 text-muted-foreground hover:border-muted-foreground/70 hover:text-foreground aria-expanded:border-muted-foreground/70 aria-expanded:text-foreground",
        // A FRAME and nothing else: `outline`'s hairline with no fill of its
        // own, so — like `ghost` — it wears the surface it sits on and hovers
        // to that surface's `--hover-fill`. `outline` paints a fill (the canvas,
        // or `input/30` in dark mode), which on any other surface — the app
        // chrome's graphite bar — shows as a lighter patch behind the label.
        // Its hairline (colour at rest and on hover, width) and its words at
        // rest are the palette's `frameBorder` / `frameHoverBorder` /
        // `frameForeground` and shape `borderFrame` — defaults the `border`
        // hairline, 1px, and the inherited words — so a theme draws a quiet
        // framed button (muted words and edge, both to the ink on hover).
        // The edge reads `--frame-edge`, which hover / open swap: a caller's
        // own border colour (an accent hairline) or the pressed one replaces
        // the reading class, so it holds in every state, as it always did.
        frame:
          "hairline-frame border-(color:--frame-edge) [--frame-edge:var(--frame-border)] text-frame-foreground hover:[--frame-edge:var(--frame-hover-border)] hover:bg-hover-fill hover:text-foreground aria-expanded:[--frame-edge:var(--frame-hover-border)] aria-expanded:bg-hover-fill aria-expanded:text-foreground",
        // A control that FLOATS over content — a zoom chip on a canvas, a
        // "Dismiss all" under the toast stack, a jump-to-bottom over a feed. It
        // paints the overlay surface (`bg-popover`), which is solid in every
        // scheme, and carries its own shadow. Every other bordered variant is
        // see-through somewhere (`outline` is `input/30` in dark mode, `frame`
        // and `ghost` have no fill), so whatever scrolls underneath shows
        // through the label. `ui-kit/no-button-shadow` sends every
        // `shadow-*` on a Button here.
        floating:
          "border-border bg-popover text-popover-foreground shadow-md hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        link: "text-primary-text underline-offset-4 hover:underline",
      },
      // A text size is the density token group's bundle for that size: height
      // (`control-*`), inline padding (`px-control-*`) and icon gap
      // (`gap-control-*`) — so a preset sets a button's width rhythm, not only
      // its height. Never a numeric `px-`/`gap-` here: that is the width a
      // theme cannot reach.
      // The icon is the size's density token (`size-control-icon-*`, the
      // density group's `controlIcon*`). Its defaults follow the TEXT, not the
      // box: `sm` sets the same 14px label as `md` (`buttonTextClassFor`), so it
      // keeps the 16px icon; only `xs`, whose text drops a rung, gets 12px.
      // The corners are the shape group's control radius roles:
      // `rounded-control` (md / lg and every ButtonGroup segment) and the
      // capped `rounded-control-sm` / `-xs` for the small sizes.
      size: {
        md: "control-md gap-control-md px-control-md [&_svg:not([class*='size-'])]:size-control-icon-md",
        default:
          "control-md gap-control-md px-control-md [&_svg:not([class*='size-'])]:size-control-icon-md",
        xs: "control-xs gap-control-xs px-control-xs rounded-control-xs in-data-[slot=button-group]:rounded-control [&_svg:not([class*='size-'])]:size-control-icon-xs",
        sm: "control-sm gap-control-sm px-control-sm rounded-control-sm in-data-[slot=button-group]:rounded-control [&_svg:not([class*='size-'])]:size-control-icon-sm",
        lg: "control-lg gap-control-lg px-control-lg [&_svg:not([class*='size-'])]:size-control-icon-lg",
        icon: "control-icon-md [&_svg:not([class*='size-'])]:size-control-icon-md",
        "icon-xs":
          "control-icon-xs rounded-control-xs in-data-[slot=button-group]:rounded-control [&_svg:not([class*='size-'])]:size-control-icon-xs",
        "icon-sm":
          "control-icon-sm rounded-control-sm in-data-[slot=button-group]:rounded-control [&_svg:not([class*='size-'])]:size-control-icon-sm",
        "icon-lg":
          "control-icon-lg [&_svg:not([class*='size-'])]:size-control-icon-lg",
        // Sized by the surrounding text, so it has no control role: its
        // weight is the fixed medium, not the themable control weight.
        inline:
          "h-auto rounded-[min(var(--radius-md),8px)] p-2xs align-middle text-[1em] font-medium [&_svg:not([class*='size-'])]:icon-auto",
        // Sized by the picture it wraps, as wide as its container: the
        // spinner is laid over the picture, never beside it.
        picture:
          "relative h-auto w-full rounded-[min(var(--radius-md),8px)] p-2xs [&_svg:not([class*='size-'])]:size-control-icon-md",
      },
      // A pill's rounded ends take room a rectangle's corners don't: `pill-ends`
      // adds the shape group's pill extra to both sides of the size's own
      // `px-control-*`. Icon sizes have no inline padding, so it is inert there.
      shape: {
        default: "",
        pill: "rounded-full! pill-ends",
      },
      // Set by `pressed` alone (never by a caller's class): the look is in
      // `compoundVariants`, per variant.
      pressed: {
        true: "",
        false: "",
      },
      // Which pressed look (`pressedLook`): drawn only with `pressed`, in
      // `compoundVariants`.
      pressedLook: {
        shown: "",
        marked: "",
      },
    },
    compoundVariants: [
      // A pressed quiet button wears one of the palette's two pressed trios,
      // its hover and an open popover's state included, so on never reads as
      // off: `shown` (a panel or mode is open) `pressed` / `pressedForeground`
      // / `pressedBorder`, defaults the neutral `secondary` look; `marked` (a
      // state set on a thing: starred, done) `pressedMarked*`, defaults the
      // accent text over a faint accent tint (color-palette). The fill
      // replaces the variant's own, so a caller's `bg-*` (or
      // `aria-pressed:bg-*`) still states its own on look.
      {
        variant: ["ghost", "outline", "frame", "dashed"],
        pressed: true,
        pressedLook: "shown",
        class:
          "border-pressed-border bg-pressed text-pressed-foreground hover:bg-pressed/80 hover:text-pressed-foreground aria-expanded:bg-pressed aria-expanded:text-pressed-foreground",
      },
      {
        variant: ["ghost", "outline", "frame", "dashed"],
        pressed: true,
        pressedLook: "marked",
        class:
          "border-pressed-marked-border bg-pressed-marked text-pressed-marked-foreground hover:bg-pressed-marked/80 hover:text-pressed-marked-foreground aria-expanded:bg-pressed-marked aria-expanded:text-pressed-marked-foreground",
      },
      // A pressed `floating` button lays the fill OVER its own solid fill,
      // never in its place: a fill may be translucent (the marked tint), and
      // a floating button must stay opaque over the content it floats on.
      // Its hover is its own fill's, under the layer.
      {
        variant: "floating",
        pressed: true,
        pressedLook: "shown",
        class:
          "border-pressed-border bg-[image:linear-gradient(var(--pressed),var(--pressed))] text-pressed-foreground hover:text-pressed-foreground aria-expanded:text-pressed-foreground",
      },
      {
        variant: "floating",
        pressed: true,
        pressedLook: "marked",
        class:
          "border-pressed-marked-border bg-[image:linear-gradient(var(--pressed-marked),var(--pressed-marked))] text-pressed-marked-foreground hover:text-pressed-marked-foreground aria-expanded:text-pressed-marked-foreground",
      },
      // A pressed `secondary` (a filled chip among filled chips: the playing
      // chord) takes the primary fill, the look it flipped to by hand.
      {
        variant: "secondary",
        pressed: true,
        class:
          "bg-primary text-primary-foreground tones-on-primary hover:bg-primary/80 aria-expanded:bg-primary aria-expanded:text-primary-foreground",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
      shape: "default",
      pressed: false,
      pressedLook: "shown",
    },
  },
);

/**
 * How long a button is busy before it looks it. Most actions are one write
 * that settles in tens of milliseconds: a spinner for those is a flash. The
 * same wait as `<Loading>`'s (`loading.css`).
 */
const LOADING_LOOK_DELAY_MS = 120;

/**
 * True once `busy` has held for `LOADING_LOOK_DELAY_MS`; false with it. The
 * frame after the delay is waited for too: when the page stalls, the timer and
 * the action's answer are both due at its end, and the answer must win rather
 * than land one drawn frame later.
 */
function useLoadingLook(busy: boolean): boolean {
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!busy) return;
    let frame = 0;
    const timer = setTimeout(() => {
      frame = requestAnimationFrame(() => setDue(true));
    }, LOADING_LOOK_DELAY_MS);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      setDue(false);
    };
  }, [busy]);
  return busy && due;
}

/**
 * `loading` makes the button busy. It is also driven automatically: if
 * `onClick` returns a promise, the button is busy until it settles — so any
 * async action is double-click-proof and self-indicating with zero
 * per-call-site wiring.
 *
 * Busy is two things, on two clocks. Clicks are refused AT ONCE (a submit's
 * included), with nothing drawn: the button keeps its look, its hover and its
 * focus. The spinner, the dimming and the disabled
 * state come only once it has been busy for `LOADING_LOOK_DELAY_MS`, so a
 * quick action never flashes them. `data-loading` marks busy from the start.
 *
 * The public `onClick` type is
 * left as base-ui's standard handler so consumers and value-returning handlers
 * keep type-checking; the promise is detected at runtime.
 *
 * `tooltip` (see {@link Tooltipped}) is the button's hover name — the themed
 * tooltip, never the native `title`, which the props reject. An icon-shaped
 * button with a plain-string tooltip and no `aria-label` takes the tooltip as
 * its accessible name, as the native `title` used to give it.
 *
 * A disabled button with a tooltip keeps it: it is disabled through
 * `aria-disabled` (base-ui's `focusableWhenDisabled` — clicks and key presses
 * are still refused) instead of the native attribute, which swallows every
 * pointer event, so hovering or focusing it still says what it is and why it
 * cannot be used.
 */
type ButtonVariant = NonNullable<
  VariantProps<typeof buttonVariants>["variant"]
>;

/** The variants that can draw a pressed state: the quiet ones (the pressed
 *  palette trio) and `secondary` (the primary fill). */
const PRESSABLE_VARIANTS = [
  "ghost",
  "outline",
  "frame",
  "dashed",
  "floating",
  "secondary",
] as const satisfies readonly ButtonVariant[];
type PressableVariant = (typeof PRESSABLE_VARIANTS)[number];

/** Can this variant draw a pressed state (take `pressed`)? */
function isPressableVariant(
  variant: ButtonVariant,
): variant is PressableVariant {
  return (PRESSABLE_VARIANTS as readonly ButtonVariant[]).includes(variant);
}

/**
 * A toggle's state is `pressed`, never `aria-pressed`: `pressed` sets the
 * attribute AND draws the variant's pressed look, so a toggle cannot be
 * written that reads the same on and off. Only a variant that can draw it
 * takes it — a `default`, `destructive` or `link` button is already its own
 * loudest look, so `pressed` on one is a type error.
 */
type ButtonPressable =
  | {
      variant?: Exclude<ButtonVariant, PressableVariant>;
      pressed?: never;
      pressedLook?: never;
    }
  | {
      variant: PressableVariant;
      /** On / open: sets `aria-pressed` and draws the pressed look.
       *  One toggle only: a pick-one choice among buttons is
       *  `SegmentedControl variant="group"` (toggle-chip), never a row of
       *  Buttons each `pressed={o === value}`. */
      pressed?: boolean;
      pressedLook?: PressedLook;
    };

/**
 * What a pressed toggle says, which picks its look:
 * - `shown` (default) — a panel, a view or a mode is open (Pages, Files,
 *   Wrap lines, Match case): neutral, color-palette `pressed` /
 *   `pressedForeground` / `pressedBorder`.
 * - `marked` — a state set on a thing (bookmarked, starred, done, Autoplay
 *   on): the accent, `pressedMarked` / `pressedMarkedForeground` /
 *   `pressedMarkedBorder`.
 * A pressed `secondary` takes the primary fill either way.
 */
type PressedLook = "shown" | "marked";

/** Button's props without `K`, each pressable arm kept apart (a plain `Omit`
 *  over the union would merge them and lose which variants take `pressed`). */
type ButtonPropsWithout<K extends PropertyKey> = ButtonOwnProps extends infer P
  ? P extends unknown
    ? Omit<P, K>
    : never
  : never;

type ButtonOwnProps = Omit<ButtonPrimitive.Props, "title" | "aria-pressed"> &
  Omit<
    VariantProps<typeof buttonVariants>,
    "size" | "variant" | "pressed" | "pressedLook"
  > &
  ButtonPressable &
  DensityControlled &
  Tooltipped & {
    /**
     * The button's shape: `text` (default) a label at the ambient density,
     * `icon` a square glyph box at it, `inline` the surrounding text's height,
     * `picture` the whole box of a picture it wraps (a cover, a thumbnail),
     * its spinner laid over the picture.
     */
    aspect?: "text" | "icon" | "inline" | "picture";
    loading?: boolean;
  };

function Button({
  className,
  variant = "default",
  aspect = "text",
  shape = "default",
  pressed,
  pressedLook = "shown",
  loading = false,
  disabled = false,
  onClick,
  tooltip,
  tooltipSide,
  tooltipAlign,
  children,
  ...props
}: ButtonOwnProps) {
  // Density (height) is ALWAYS ambient — read from `useControlSize()` (set by a
  // toolbar/slot/region), never a per-instance dial that can desync from
  // neighbors. `aspect` selects the orthogonal SHAPE axis: "text" → text density,
  // "icon" → a square icon box at that same density, "inline" → the inline escape
  // (collapses to surrounding text height), "picture" → the box of the picture
  // it wraps. There is no per-instance density override.
  const density = useControlSize();
  const resolvedSize =
    aspect === "inline" || aspect === "picture"
      ? aspect
      : aspect === "icon"
        ? iconSizeFor(density)
        : textSizeFor(density);

  // Text size flows through the shared density→text policy (textStepFor, also
  // consumed by Badge + Text). The `inline` aspect keeps its own `text-[1em]`
  // (collapses to surrounding text height), so it opts out.
  const textClass =
    aspect === "inline" ? undefined : buttonTextClassFor(density);

  // Auto-pending: if the handler returns a promise, the button is busy until
  // it settles. The ref refuses a second click before the next render; the
  // state draws. Guard setState against unmount mid-flight.
  const inFlight = useRef(false);
  const [autoPending, setAutoPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const handleClick: NonNullable<ButtonPrimitive.Props["onClick"]> = (
    event,
  ) => {
    if (loading || inFlight.current) {
      // What a disabled button does: no submit, and no click for a parent.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const result = onClick?.(event) as unknown;
    if (result && typeof (result as { then?: unknown }).then === "function") {
      inFlight.current = true;
      setAutoPending(true);
      void Promise.resolve(result).finally(() => {
        inFlight.current = false;
        if (mounted.current) setAutoPending(false);
      });
    }
  };

  const busy = loading || autoPending;
  const looksLoading = useLoadingLook(busy);
  // Icon-shaped buttons have no label, so the spinner replaces the glyph;
  // text buttons keep their label with the spinner as a leading indicator; a
  // picture keeps its box, the spinner on a solid disc over its middle.
  const iconOnly = resolvedSize.startsWith("icon");

  const ariaLabel =
    props["aria-label"] ??
    (aspect === "icon" && typeof tooltip === "string" ? tooltip : undefined);

  return (
    <WithTooltip content={tooltip} side={tooltipSide} align={tooltipAlign}>
      <ButtonPrimitive
        data-slot="button"
        className={cn(
          buttonVariants({
            variant,
            size: resolvedSize,
            shape,
            pressed: pressed === true,
            pressedLook,
          }),
          textClass,
          className,
        )}
        disabled={disabled || looksLoading}
        focusableWhenDisabled={hasTooltip(tooltip)}
        data-loading={busy || undefined}
        onClick={handleClick}
        // Before the spread: an `aria-pressed` the types cannot see (a
        // library's `render` merge) is not dropped by an unset `pressed`.
        aria-pressed={pressed}
        {...props}
        aria-label={ariaLabel}
        // After the spread: a popover/menu trigger rendering this Button passes
        // its own `data-slot`, so only a marker nothing else sets survives. It is
        // how ButtonGroup tells a segment from the hidden spans a library adds.
        data-button-group-segment=""
      >
        {looksLoading ? (
          iconOnly ? (
            <Icon icon={refreshIcon} className={spinnerClass} />
          ) : aspect === "picture" ? (
            <>
              {children}
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="flex rounded-full bg-popover p-sm text-popover-foreground transition-opacity starting:opacity-0">
                  <Icon icon={refreshIcon} className={spinnerClass} />
                </span>
              </span>
            </>
          ) : (
            <>
              <Icon icon={refreshIcon} className={spinnerClass} />
              {children}
            </>
          )
        ) : (
          children
        )}
      </ButtonPrimitive>
    </WithTooltip>
  );
}

export { Button, buttonVariants, isPressableVariant };
export type {
  ButtonPropsWithout,
  ButtonVariant,
  ControlSize,
  PressableVariant,
  PressedLook,
};
