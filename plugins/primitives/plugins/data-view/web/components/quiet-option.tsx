import type { ReactNode } from "react";
import type { BadgeVariant } from "@plugins/primitives/plugins/css/plugins/badge/core";
import {
  STATUS_TONE_FILL,
  STATUS_TONE_TEXT,
} from "@plugins/primitives/plugins/css/plugins/status-dot/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { DATA_VIEW_ROW_TERM_PICK } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import type { FieldOption } from "../../core";

/** A variant's ink as a dot fill — a status tone's is the status dot's own
 *  (`STATUS_TONE_FILL`). `muted` / `absent` say nothing about the value, so
 *  their dot is the faint one an option with no colour gets. */
const VARIANT_DOT: Record<BadgeVariant, string> = {
  ...STATUS_TONE_FILL,
  muted: "bg-faint-foreground",
  primary: "bg-primary",
  absent: "bg-faint-foreground",
  "categorical-1": "bg-categorical-1",
  "categorical-2": "bg-categorical-2",
  "categorical-3": "bg-categorical-3",
  "categorical-4": "bg-categorical-4",
  "categorical-5": "bg-categorical-5",
  "categorical-6": "bg-categorical-6",
  "categorical-7": "bg-categorical-7",
  "categorical-8": "bg-categorical-8",
  "categorical-9": "bg-categorical-9",
  "categorical-10": "bg-categorical-10",
};

/**
 * One option value drawn QUIET — `● label`, no filled chip: the dot in the
 * option's own colour (its `tint` token, else its `swatch`, else its
 * `variant`'s ink, else faint), the label in the run's own ink. The quiet
 * presentation of a chip-typed cell (`TableCellProps.presentation`), and the
 * read of a tinted option with no `variant`. The `hint` is the label's
 * tooltip, as it is the chip's.
 *
 * A theme may draw the term as an OUTLINED chip instead (`rowTermForm:
 * chip`): the same dot and label inside a hairline box
 * (`rowTermChipBorder` / `Radius` / `PadX` / `Ink`), the dot dropped under
 * `rowTermChipDot: hide` — never the table's filled chip. Read by style
 * query, so the default (`dot`) draws exactly the run above. The words' type
 * is the theme's `rowTerm` pick, by default the line's own.
 */
export function QuietOption({
  option,
  label,
}: {
  /** The value's option, when the field declares one. */
  option: FieldOption | undefined;
  /** What to print — the option's label, or the raw value without one. */
  label: string;
}): ReactNode {
  const style =
    option?.tint !== undefined
      ? { backgroundColor: `var(${option.tint})` }
      : option?.swatch !== undefined
        ? { backgroundColor: option.swatch }
        : undefined;
  return (
    <Line as="span" className={cn("gap-xs", TERM_CHIP)}>
      <span
        aria-hidden
        data-enum-dot=""
        className={cn(
          "inline-block size-[7px] rounded-full",
          rigidClass(),
          style === undefined && VARIANT_DOT[option?.variant ?? "muted"],
          TERM_CHIP_DOT,
        )}
        style={style}
      />
      <Text pick={DATA_VIEW_ROW_TERM_PICK} title={option?.hint}>
        {label}
      </Text>
    </Line>
  );
}

/** The term as an outlined chip (`rowTermForm: chip`); nothing by default.
 *  Spelled out whole: Tailwind generates only the classes it reads. */
const TERM_CHIP = cn(
  "[@container_style(--row-term-form:chip)]:border",
  "[@container_style(--row-term-form:chip)]:border-row-term-chip-border",
  "[@container_style(--row-term-form:chip)]:rounded-row-term-chip",
  "[@container_style(--row-term-form:chip)]:px-row-term-chip",
  "[@container_style(--row-term-form:chip)]:text-row-term-chip-ink",
);

/** The chip's dot, dropped under `rowTermChipDot: hide`. */
const TERM_CHIP_DOT =
  "[@container_style(--row-term-form:chip)]:[@container_style(--row-term-chip-dot:hide)]:hidden";

/** A variant's ink as a glyph colour, beside {@link VARIANT_DOT}. */
const VARIANT_INK: Record<BadgeVariant, string> = {
  ...STATUS_TONE_TEXT,
  muted: "text-faint-foreground",
  primary: "text-primary-text",
  absent: "text-faint-foreground",
  "categorical-1": "text-categorical-1",
  "categorical-2": "text-categorical-2",
  "categorical-3": "text-categorical-3",
  "categorical-4": "text-categorical-4",
  "categorical-5": "text-categorical-5",
  "categorical-6": "text-categorical-6",
  "categorical-7": "text-categorical-7",
  "categorical-8": "text-categorical-8",
  "categorical-9": "text-categorical-9",
  "categorical-10": "text-categorical-10",
};

/**
 * One option value drawn as a GLYPH — the form a state takes in a row's lead:
 * the option's `icon` in its colour (its `tint` token, else its `variant`'s
 * ink), else the quiet dot alone. The label is its tooltip and its accessible
 * name, since the glyph stands for the words.
 */
export function OptionGlyph({
  option,
  label,
}: {
  option: FieldOption;
  label: string;
}): ReactNode {
  const tip = option.hint ? `${label} — ${option.hint}` : label;
  if (option.icon !== undefined) {
    return (
      <Line
        as="span"
        role="img"
        aria-label={label}
        title={tip}
        data-option-glyph=""
        className={cn(
          rigidClass(),
          option.tint === undefined && VARIANT_INK[option.variant ?? "muted"],
        )}
        style={
          option.tint === undefined
            ? undefined
            : { color: `var(${option.tint})` }
        }
      >
        <Icon icon={option.icon} />
      </Line>
    );
  }
  const style =
    option.tint !== undefined
      ? { backgroundColor: `var(${option.tint})` }
      : option.swatch !== undefined
        ? { backgroundColor: option.swatch }
        : undefined;
  return (
    <span
      role="img"
      aria-label={label}
      title={tip}
      data-option-glyph=""
      data-enum-dot=""
      className={cn(
        "inline-block size-[7px] rounded-full",
        rigidClass(),
        style === undefined && VARIANT_DOT[option.variant ?? "muted"],
      )}
      style={style}
    />
  );
}
