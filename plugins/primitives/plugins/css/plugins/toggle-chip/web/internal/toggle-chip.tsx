import {
  Button,
  ButtonGroup,
  cn,
  controlsGapClassFor,
  hasTooltip,
  type ControlSize,
  type DensityControlled,
  type Tooltipped,
  useControlSize,
  WithTooltip,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import {
  paintClass,
  type PaintClass,
} from "@plugins/primitives/plugins/css/plugins/badge/core";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import type { Passthrough } from "@plugins/primitives/plugins/passthrough/core";
import type React from "react";

export type ToggleChipVariant = "solid" | "ghost" | "tinted" | "outline";
export type ToggleChipSize = "sm" | "md";

// The chip's two-level scale sits one notch under the control scale by design
// (chips read slightly smaller than the buttons beside them): "sm" → control-xs,
// "md" → control-sm. Map the ambient 4-level density onto it so an unsized chip in
// a toolbar matches a same-density button's height as closely as the scale allows
// (`sm` density → "md" → control-sm = a `sm` button). Above `sm` it caps at "md".
function chipSizeForDensity(density: ControlSize): ToggleChipSize {
  return density === "xs" ? "sm" : "md";
}

// The off state `solid` and `tinted` share: a chip that reads as an outlined
// control whichever colour its on state wears. One spelling, so the two cannot
// drift into looking like different buttons while switched off.
const BORDERED_OFF = paintClass(
  "border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
);

const VARIANT_CLASS: Record<
  ToggleChipVariant,
  { active: PaintClass; inactive: PaintClass }
> = {
  // stats look: filled primary when on, bordered background when off. The
  // on colours are the ones the region publishes (`--toggle-chip-on-fill` /
  // `-ink` / `-border`, app.css), primary while unset: a DataView's quick
  // filter publishes its `quickFilterActive*` tokens there.
  solid: {
    active: paintClass(
      "border border-toggle-chip-on-border bg-toggle-chip-on-fill text-toggle-chip-on-ink",
    ),
    inactive: BORDERED_OFF,
  },
  // filter look: accent fill when on, transparent ghost when off
  ghost: {
    active: paintClass("bg-accent text-accent-foreground"),
    inactive: paintClass(
      "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
    ),
  },
  // attach look: the SAME bordered chip when off as `solid`, tinted rather than
  // filled when on — the accent arrives as a wash, a line and the label's
  // colour instead of as a block of primary. For a chip that sits in a row of
  // its own kind and is toggled often, where a solid fill reads as an alert.
  // Both states carry one `border`, so switching it on cannot move its
  // neighbours by a pixel.
  tinted: {
    active: paintClass(
      "border border-primary/40 bg-primary/10 text-primary-text",
    ),
    inactive: BORDERED_OFF,
  },
  // pill-row look: a hairline-outlined pill on whatever is behind it when off,
  // the inverted fill (`secondary`) when on — a row of category pills on a
  // designed page, where the selected one reads as the solid one. Both states
  // carry one `border`, so switching cannot move the neighbours.
  outline: {
    active: paintClass(
      "border border-secondary bg-secondary text-secondary-foreground",
    ),
    inactive: paintClass(
      "border border-foreground/16 text-muted-foreground hover:border-foreground/30 hover:text-foreground",
    ),
  },
};

/**
 * A toggle chip IS a `Badge`, so its passthrough lands where Badge's does — the
 * chip shell, never the truncating label span inside it. See
 * {@link Passthrough}.
 */
export interface ToggleChipProps
  extends DensityControlled, Tooltipped, Passthrough {
  /** Whether the chip reads as selected/on. Drives the active vs inactive color pair. */
  active: boolean;
  /**
   * Color treatment. "solid" = filled-primary when on, bordered when off
   * (controls); "ghost" = accent fill when on, transparent when off (filters);
   * "tinted" = accent wash + accent line + accent label when on, bordered when
   * off (attach toggles); "outline" = inverted fill when on, a transparent
   * outlined pill when off (category pills on a designed page). Default "solid".
   */
  variant?: ToggleChipVariant;
  /** Leading icon, rendered before children. */
  icon?: React.ReactNode;
  /** Words after the label (a count): the Badge's `suffix`, on the label's
   *  baseline and the chip's gap, never part of the truncating label. */
  suffix?: React.ReactNode;
  /** Graphic marks after the label (a dot): the Badge's `trailing`, each
   *  centred on the chip's line and its gap. Words go in `suffix`. */
  trailing?: React.ReactNode;
  /** Element to render. Default "button"; pass "a" for link-style chips. */
  as?: React.ElementType;
  /**
   * Refuses presses. A disabled chip with a `tooltip` keeps it (as Button
   * does): it is disabled through `aria-disabled`, presses swallowed, instead
   * of the native attribute, which drops every pointer event — so hovering it
   * still says why it cannot be pressed.
   */
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function ToggleChip({
  active,
  variant = "solid",
  icon,
  suffix,
  trailing,
  as: As = "button",
  disabled,
  className,
  children,
  ...rest
}: ToggleChipProps) {
  // Size is inherited from the ambient density (defaults to "md" → "md").
  const density = useControlSize();
  const effectiveSize = chipSizeForDensity(density);
  const isButton = As === "button";
  // Auto toggle semantics for plain buttons; defer to the caller's role
  // (e.g. SegmentedControl's role="radio" + aria-checked) when one is supplied.
  const ariaPressed = isButton && rest.role === undefined ? active : undefined;
  const disabledWithTooltip =
    isButton && disabled === true && hasTooltip(rest.tooltip);
  return (
    <Badge
      as={As}
      shape="pill"
      icon={icon}
      suffix={suffix}
      trailing={trailing}
      colorClass={
        active ? VARIANT_CLASS[variant].active : VARIANT_CLASS[variant].inactive
      }
      type={isButton ? "button" : undefined}
      disabled={isButton && !disabledWithTooltip ? disabled : undefined}
      aria-pressed={ariaPressed}
      data-slot="toggle-chip"
      // eslint-disable-next-line control-size/no-adhoc-density -- ToggleChip IS the density-deriving primitive: control-xs/control-sm here is the height it maps from ambient density (chipSizeForDensity), applied to the composed Badge shell — not a per-instance consumer override.
      className={cn(
        // ToggleChip's identity over the shared chip shell: a control that
        // matches the buttons beside it — at `md`, the small button's height,
        // inline padding and gap — with hover/disabled transitions.
        "transition-colors [&:disabled]:pointer-events-none disabled:opacity-50 disabled:cursor-default",
        effectiveSize === "sm" && "control-xs p-chip text-2xs",
        effectiveSize === "md" &&
          "control-sm px-control-sm gap-control-sm text-caption",
        className,
      )}
      {...rest}
      {...(disabledWithTooltip && {
        "aria-disabled": true,
        onClick: (e: React.MouseEvent) => e.preventDefault(),
      })}
    >
      {children}
    </Badge>
  );
}

/**
 * One segment. Either LABELLED — its visible label names it (an icon and a
 * tooltip are extras) — or ICON-ONLY: no label, an icon, and a plain-string
 * `tooltip` that is both its hover tip and its accessible name (Button's
 * icon-only rule), so a nameless radio has no spelling.
 */
export type SegmentedOption<T extends SegmentedValue> = {
  id: T;
  /**
   * A count drawn after the label as a filled pill (a tab's unread messages).
   * Absent ⇒ no badge; `0` is drawn — a caller with nothing to count omits it.
   */
  count?: number;
} & (
  | {
      label: Exclude<React.ReactNode, undefined | null | boolean>;
      icon?: React.ReactNode;
      tooltip?: React.ReactNode;
    }
  | { label?: never; icon: React.ReactNode; tooltip: string }
);

/**
 * The accessible name an option's radio takes beyond its own text: the
 * icon-only arm's tooltip. A labelled arm whose label is `""` would be a
 * nameless radio the union cannot see (`""` is a string), so it throws.
 */
function iconOnlyName<T extends SegmentedValue>(
  opt: SegmentedOption<T>,
): string | undefined {
  if (opt.label === undefined) return opt.tooltip;
  if (opt.label === "")
    throw new Error(
      `SegmentedControl option "${String(opt.id)}" has an empty label: omit \`label\` and give an icon-only option a string \`tooltip\` (its accessible name).`,
    );
  return undefined;
}

/**
 * A segmented control's look: one of the chip colour treatments (each segment a
 * `ToggleChip`), or `"underline"` — a tab strip: bare segments on one hairline,
 * the selected one in the foreground over a 2px underline sitting ON that
 * hairline (a page's section tabs, where pills would read as filters), or
 * `"track"` — a classic segmented control: the segments sit in one tinted,
 * bordered track and the selected one is raised onto the surface (a form
 * field's value, where the choices are parts of ONE control, not filters), or
 * `"group"` — a row of ui-kit `Button`s joined in a `ButtonGroup`, the picked
 * one the primary fill and the rest outlined (an answer in a form — Yes / No —
 * drawn as the buttons beside it are).
 */
export type SegmentedVariant =
  ToggleChipVariant | "underline" | "track" | "group";

/** What an option names: a string id, or a boolean for a Yes / No pick. */
export type SegmentedValue = string | boolean;

export interface SegmentedControlProps<
  T extends SegmentedValue,
> extends DensityControlled {
  options: readonly SegmentedOption<T>[];
  /** The selected option's id; `null` = none selected (the value is
   *  something no option names — a hand-edited filter, say). */
  value: T | null;
  onChange: (id: T) => void;
  /** The segments' look (see {@link SegmentedVariant}). Default "solid". */
  variant?: SegmentedVariant;
  /** Wrapper override (e.g. spacing). */
  className?: string;
  /** The group's accessible name (its visible heading, when it has one). */
  label?: string;
  /**
   * Chips that do not fit wrap onto the next line instead of running past the
   * group's box. Chip variants only: an underline strip is one rule, never
   * wrapped. Default false (one line).
   */
  wrap?: boolean;
}

/**
 * The count a segment carries after its label, in the look the density
 * group's `segmentCount` token picks: a filled primary pill (`badge`), or a
 * quiet number (`quiet`: no fill, no padding, the caption rung at the normal
 * weight, in `segmentCountInk`). Read with a style query (the token is
 * inherited from the theme scope), so no wrapper is needed.
 */
function CountBadge({ count }: { count: number }) {
  return (
    <Badge
      shape="pill"
      colorClass={paintClass(
        "bg-primary text-primary-foreground [@container_style(--segment-count:quiet)]:bg-transparent [@container_style(--segment-count:quiet)]:text-segment-count-ink",
      )}
      className="[@container_style(--segment-count:quiet)]:p-none [@container_style(--segment-count:quiet)]:text-caption [@container_style(--segment-count:quiet)]:font-normal"
    >
      {count}
    </Badge>
  );
}

// The underline tab's height sits one notch ABOVE the control scale (a tab strip
// heads a page section, so it reads taller than the buttons in it): xs → sm,
// sm → md, md/lg → lg.
const UNDERLINE_TAB_SIZE: Record<ControlSize, string> = {
  xs: "control-sm px-control-xs gap-control-xs",
  sm: "control-md px-control-sm gap-control-sm",
  md: "control-lg px-control-md gap-control-sm",
  lg: "control-lg px-control-md gap-control-md",
};

interface UnderlineTabProps {
  active: boolean;
  icon: React.ReactNode;
  label: React.ReactNode;
  count: number | undefined;
  tooltip: React.ReactNode;
  ariaLabel: string | undefined;
  onSelect: () => void;
}

/**
 * One segment of the underline strip: icon · label · count on one line, muted
 * until selected; the selected tab's underline is a decorative bar pulled 1px
 * down onto the strip's hairline (so the two read as one rule), inset from the
 * tab's edges. A child element, not `::after`: control lint reads a pseudo's
 * `after:h-* after:rounded-*` as the button's own geometry.
 */
function UnderlineTab({
  active,
  icon,
  label,
  count,
  tooltip,
  ariaLabel,
  onSelect,
}: UnderlineTabProps) {
  const density = useControlSize();
  return (
    <WithTooltip content={tooltip}>
      <button
        type="button"
        role="radio"
        aria-checked={active}
        aria-label={ariaLabel}
        data-slot="segmented-control-item"
        onClick={onSelect}
        className={cn(
          "relative inline-flex shrink-0 items-center whitespace-nowrap transition-colors",
          UNDERLINE_TAB_SIZE[density],
          active
            ? "text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {icon}
        {label != null && <Text variant="control">{label}</Text>}
        {count !== undefined && <CountBadge count={count} />}
        {active && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-foreground"
          />
        )}
      </button>
    </WithTooltip>
  );
}

export function SegmentedControl<T extends SegmentedValue>({
  options,
  value,
  onChange,
  variant = "solid",
  className,
  label,
  wrap = false,
}: SegmentedControlProps<T>) {
  // The chip variants' segments are ToggleChips, drawn a notch under the
  // ambient density; their gap keeps neighbouring touch hit areas apart.
  const chipRung = chipSizeForDensity(useControlSize()) === "sm" ? "xs" : "sm";
  if (variant === "group") {
    // Joined into one ButtonGroup; with `wrap`, separate buttons that wrap
    // (a long list in a narrow column), since a joined group cannot break.
    // The joined row keeps ButtonGroup's own `data-slot="button-group"`
    // (its segments' corners key on it), so only the wrapped row carries the
    // control's slot.
    const Row = wrap ? WrappedButtons : ButtonGroup;
    return (
      <Row role="radiogroup" aria-label={label} className={className}>
        {options.map((opt) => {
          const picked = opt.id === value;
          return (
            <Button
              key={String(opt.id)}
              // The pick is the primary fill, not a pressed toggle's tint: a
              // pick-one answer names which, a toggle only on or off.
              variant={picked ? "default" : "outline"}
              aspect={opt.label === undefined ? "icon" : "text"}
              role="radio"
              aria-checked={picked}
              aria-label={iconOnlyName(opt)}
              tooltip={opt.tooltip}
              data-slot="segmented-control-item"
              onClick={() => onChange(opt.id)}
            >
              {opt.icon}
              {opt.label ?? null}
              {opt.count !== undefined && <CountBadge count={opt.count} />}
            </Button>
          );
        })}
      </Row>
    );
  }
  if (variant === "track") {
    return (
      <div
        role="radiogroup"
        aria-label={label}
        data-slot="segmented-control"
        className={cn(
          // Its edge and padding are density's `segmentTrackEdge` /
          // `segmentTrackPad` (1px and `2xs` by default).
          "inline-flex max-w-full gap-2xs rounded-segment-track border-segment-track border-segment-track-border bg-segment-track-fill p-segment-track",
          wrap ? "flex-wrap" : "flex-nowrap",
          className,
        )}
      >
        {options.map((opt) => (
          <TrackSegment
            key={String(opt.id)}
            active={opt.id === value}
            icon={opt.icon}
            label={opt.label}
            count={opt.count}
            tooltip={opt.tooltip}
            ariaLabel={iconOnlyName(opt)}
            onSelect={() => onChange(opt.id)}
          />
        ))}
      </div>
    );
  }
  if (variant === "underline") {
    if (wrap)
      throw new Error("SegmentedControl: an underline strip cannot wrap");
    return (
      <div
        role="radiogroup"
        aria-label={label}
        data-slot="segmented-control"
        className={cn(
          "flex shrink-0 flex-nowrap gap-2xs border-b border-border",
          className,
        )}
      >
        {options.map((opt) => (
          <UnderlineTab
            key={String(opt.id)}
            active={opt.id === value}
            icon={opt.icon}
            label={opt.label}
            count={opt.count}
            tooltip={opt.tooltip}
            ariaLabel={iconOnlyName(opt)}
            onSelect={() => onChange(opt.id)}
          />
        ))}
      </div>
    );
  }
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-slot="segmented-control"
      className={cn(
        "flex shrink-0",
        controlsGapClassFor(chipRung),
        wrap ? "flex-wrap" : "flex-nowrap",
        className,
      )}
    >
      {options.map((opt) => (
        <ToggleChip
          key={String(opt.id)}
          role="radio"
          aria-checked={opt.id === value}
          data-slot="segmented-control-item"
          active={opt.id === value}
          variant={variant}
          icon={opt.icon}
          tooltip={opt.tooltip}
          aria-label={iconOnlyName(opt)}
          suffix={
            opt.count === undefined ? undefined : (
              <CountBadge count={opt.count} />
            )
          }
          onClick={() => onChange(opt.id)}
        >
          {opt.label ?? null}
        </ToggleChip>
      ))}
    </div>
  );
}

/** The `"group"` variant's wrapping row: separate buttons on the extra-small
 *  gap, wrapping onto the next line. */
function WrappedButtons(props: React.ComponentProps<typeof Cluster>) {
  return <Cluster gap="xs" data-slot="segmented-control" {...props} />;
}

/**
 * A theme's segment geometry (shape's `radiusSegment`, density's
 * `segmentHeight` / `segmentPadX`), each applied only when set: unset
 * (`initial`) the segment keeps its control size's own.
 */
const SEGMENT_THEMED_CLASS =
  "[@container_not_style(--radius-segment:initial)]:rounded-segment [@container_not_style(--segment-height:initial)]:h-segment [@container_not_style(--segment-pad-x:initial)]:px-segment";

/**
 * One segment of the `"track"` variant: a borderless button inside the track,
 * muted until selected; the selected one is raised onto the surface (its fill
 * and ring the `segmentOn*` tokens: the page's background and a hairline by
 * default; its drop shadow `shadow-segment-on`, none by default), its label
 * in the foreground — so the pick reads as a part of one control lifted out
 * of it.
 */
function TrackSegment({
  active,
  icon,
  label,
  count,
  tooltip,
  ariaLabel,
  onSelect,
}: UnderlineTabProps) {
  // The compact density (a footer's small switch) draws its compact segment;
  // every other one the small segment it always had.
  const compact = useControlSize() === "xs";
  return (
    <WithTooltip content={tooltip}>
      <button
        type="button"
        role="radio"
        aria-checked={active}
        aria-label={ariaLabel}
        data-slot="segmented-control-item"
        onClick={onSelect}
        className={cn(
          "inline-flex shrink-0 items-center whitespace-nowrap transition-colors",
          compact
            ? "control-xs px-control-xs gap-control-xs rounded-control-xs"
            : "control-sm px-control-sm gap-control-sm rounded-control-sm",
          SEGMENT_THEMED_CLASS,
          active
            ? "bg-segment-on-fill text-foreground inset-ring inset-ring-segment-on-ring shadow-segment-on"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {icon}
        {label != null && (
          <Text
            variant="control"
            className={active ? "font-semibold" : undefined}
          >
            {label}
          </Text>
        )}
        {count !== undefined && <CountBadge count={count} />}
      </button>
    </WithTooltip>
  );
}
