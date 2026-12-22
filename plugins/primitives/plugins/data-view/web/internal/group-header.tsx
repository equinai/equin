import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { Input } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  SectionHeaderRow,
  type RowFocus,
  type SectionHeaderRowFoldTrigger,
} from "@plugins/primitives/plugins/css/plugins/row/web";
import { RowActions } from "@plugins/primitives/plugins/row-actions/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  DATA_VIEW_PICKS,
  DATA_VIEW_SUBGROUP_LABEL_PICK,
} from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import {
  dataPart,
  formatSectionCount,
  type DataViewSection,
  type DataViewSectionIdentity,
} from "@plugins/primitives/plugins/data-view/core";

/** The part names the header's own pieces carry (`SectionHeaderRow` draws them). */
const HEADER_PARTS = {
  rule: dataPart("dv.group-rule")["data-part"],
  chevron: dataPart("dv.group-chevron")["data-part"],
};

/**
 * The identity's colour as a CSS colour: a declared token (`tint`) read
 * through its var, else the user's own `#rrggbb` (`swatch`) — the one thing
 * painted through `style`. `undefined` when the identity has neither.
 */
function identityColor(identity: DataViewSectionIdentity): string | undefined {
  if (identity.tint !== undefined) return `var(${identity.tint})`;
  return identity.swatch;
}

/**
 * The identity chip before a header's label: the section value's glyph on a
 * rounded tile (`groupChip*` tokens). Its ink is the value's colour when it
 * has one, else the header's own — and the tile's default fill is that ink at
 * a low mix (`currentColor`), so one colour paints both.
 */
function GroupChip({
  icon,
  color,
}: {
  icon: NonNullable<DataViewSectionIdentity["icon"]>;
  color: string | undefined;
}): ReactNode {
  return (
    <Center
      as="span"
      aria-hidden
      {...dataPart("dv.group-chip")}
      className={cn(
        "size-group-chip rounded-group-chip bg-group-chip-fill",
        rigidClass(),
      )}
      style={color === undefined ? undefined : { color }}
    >
      <Icon icon={icon} className="size-group-chip-icon" />
    </Center>
  );
}

/**
 * The section colour's dot (an identity with a colour but no glyph — a tag's
 * stored hex), ahead of its label.
 */
function SectionSwatch({ color }: { color: string }): ReactNode {
  return (
    <span
      aria-hidden
      data-section-swatch
      className={cn("inline-block size-2.5 rounded-full", rigidClass())}
      style={{ backgroundColor: color }}
    />
  );
}

/**
 * The section value's picture (`identity.image` — an artist's photo) as a
 * round avatar the size of the identity chip, cropped to fill. Decorative:
 * the label names the section.
 */
function GroupAvatar({ src }: { src: string }): ReactNode {
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      {...dataPart("dv.group-avatar")}
      className={cn("size-group-chip rounded-full object-cover", rigidClass())}
    />
  );
}

/**
 * What precedes the label: the section value's picture when it has one, else
 * the identity chip when the section's value has a
 * glyph, else its colour dot when it has only a colour — a section with no
 * identity draws nothing.
 */
function identityMark(section: DataViewSection<unknown>): ReactNode {
  const identity = section.identity;
  if (identity === undefined) return null;
  if (identity.image !== undefined) return <GroupAvatar src={identity.image} />;
  const color = identityColor(identity);
  if (identity.icon !== undefined) {
    return <GroupChip icon={identity.icon} color={color} />;
  }
  return color === undefined ? null : <SectionSwatch color={color} />;
}

/**
 * A value's identity as a bare glyph — no tile: its icon inked in its colour
 * (or the text's own), else its colour dot; nothing for an identity with
 * neither. Where a group header draws the identity chip, a fold row
 * (`fold.by`) draws this, quieter, in a row's glyph place.
 */
export function DataViewIdentityGlyph({
  identity,
}: {
  identity: DataViewSectionIdentity | undefined;
}): ReactNode {
  if (identity === undefined) return null;
  const color = identityColor(identity);
  if (identity.icon !== undefined) {
    return (
      <Icon
        icon={identity.icon}
        aria-hidden
        className={rigidClass()}
        style={color === undefined ? undefined : { color }}
      />
    );
  }
  return color === undefined ? null : <SectionSwatch color={color} />;
}

/**
 * The `groupHeaderStyle` token, read by container style queries: the rule
 * shows only under `rule`, and the label wears a soft pill only under `pill`.
 * A style query reads the property off the element's parent, and the token is
 * inherited from the theme scope, so no wrapper is needed.
 */
const RULE_SHOWN = cn(
  "hidden [@container_style(--group-header-style:rule)]:block",
);
/**
 * The `groupChevronReveal` token, read the same way: under `always` an open
 * group's chevron shows at rest — faint, brightening while its header is
 * hovered or focused — not only on hover / focus.
 */
const CHEVRON_AT_REST = cn(
  "[@container_style(--group-chevron-reveal:always)]:pointer-events-auto [@container_style(--group-chevron-reveal:always)]:opacity-100",
  "[@container_style(--group-chevron-reveal:always)]:text-faint-foreground [@container_style(--group-chevron-reveal:always)]:group-hover/section-header:text-foreground [@container_style(--group-chevron-reveal:always)]:group-focus-within/section-header:text-foreground",
);
const PILL_LABEL =
  "[@container_style(--group-header-style:pill)]:bg-group-pill-fill [@container_style(--group-header-style:pill)]:px-group-pill [@container_style(--group-header-style:pill)]:rounded-full";

/**
 * The label: the `groupLabel` part, whose default rung is the row's own
 * `group` — or, for a nested sub-section (`sub`), the sub-group's
 * (`DATA_VIEW_SUBGROUP_LABEL_PICK`: the group label's rung and family unless
 * a theme sets them apart, medium weight). `step="base"`: the label inherited
 * the row's non-compact `text-group` before it was picked, so it does not
 * step down in a compact region (a gallery's cards) either.
 *
 * Its ink is `groupLabelInk` (a sub-section's `subgroupLabelInk`, the same
 * unless set) whether the section is open or shut — a shut section is marked
 * by its chevron, shown at rest, never by a dimmed name (a faded label read
 * as disabled). Inside a `pill` it reads at the foreground, as the pill's
 * fill already sets it apart.
 */
function GroupLabel({
  label,
  sub,
}: {
  label: ReactNode;
  sub: boolean;
}): ReactNode {
  return (
    <Text
      pick={sub ? DATA_VIEW_SUBGROUP_LABEL_PICK : DATA_VIEW_PICKS.groupLabel}
      step="base"
      className={cn(
        sub ? "text-subgroup-label-ink" : "text-group-label-ink",
        "[@container_style(--group-header-style:pill)]:text-foreground",
        PILL_LABEL,
      )}
      {...dataPart("dv.group-label")}
    >
      {label}
    </Text>
  );
}

export interface DataViewGroupHeaderProps {
  /** The section this header heads: its `label` and `count` are what it shows. */
  section: DataViewSection<unknown>;
  /** Moves focus onto the header's toggle (`Row`'s `focusRef`). */
  focusRef?: Ref<RowFocus>;
  /**
   * The fold this header triggers, when its rows fold in a flat list: the
   * table's (`DataTableGroup.header` hands it the group's row-fold trigger),
   * plus the click that flips it. Absent: the header is the trigger of the
   * surrounding collapsible context (`GroupedSections` wraps each section in
   * one, its body a `FoldMotion`).
   */
  fold?: SectionHeaderRowFoldTrigger;
  /**
   * The header's action slot: present when the VIEW declares header actions
   * (`GroupedSectionsProps.headerActions`, a nested table's group fold), its
   * `action` this section's affordance, hover-revealed in the trailing
   * cluster — `null` when this section has none right now.
   *
   * The slot, not the action, decides the header's height: a declared slot
   * always holds one xs control's block size (`RowActions reserve`), so an
   * action that comes or goes (Mail's "Done all" once nothing is left to
   * mark) never resizes the header and moves every row below it. Absent ⇒
   * no slot and no reservation: the header is its label line.
   */
  actionSlot?: { action: ReactNode };
  /**
   * What the header says about its section at rest
   * (`GroupedSectionsProps.sectionSummary`) — always visible, trailing the
   * label run (past the rule under `rule`), before the hover cluster.
   * `null`/absent ⇒ nothing.
   */
  summary?: ReactNode;
  /** Forwarded to the header row (the band's inline-inset choice is the caller's). */
  className?: string;
  /**
   * The section is collapsed and holds the selected row (its own, or a
   * nested sub-section's — `sectionsHoldingRow`): the header wears the
   * selected tier, so the selection folded out of sight can be found.
   */
  holdsSelection?: boolean;
  /**
   * An editable header's inline rename (`GroupEditConfig`): a double-click on
   * the label calls `onStart`; while `editing` the label is a name field,
   * selected on open — Enter or blur commits the trimmed name (an empty one
   * cancels), Escape cancels. Absent ⇒ a read-only header.
   */
  rename?: {
    editing: boolean;
    onStart: () => void;
    onDone: (name: string | null) => void;
  };
}

/**
 * The ONE rendering of a DataView group header — shared by `GroupedSections`
 * (list, gallery, tree, icons) and the table view, which draws its headers
 * inside `data-table`'s subgrid but must look the same.
 *
 * One run, `[identity][label][count][rule][chevron]`, then a section's action
 * in the trailing cluster (hover-revealed): the section's identity
 * (`DataViewSection.identity` — the chip when it has an `icon`, else a colour
 * dot), the `group` label, its count right beside it (faint), and the fold
 * chevron trailing the run (`SectionHeaderRow disclosure="trailing"`: shown on
 * hover / keyboard focus and while the section is collapsed). The theme's
 * `groupHeaderStyle` token picks the treatment in CSS, never in props:
 *
 * - **caption** (default) — the run alone, a caption over the rows.
 * - **rule** — a hairline fills the row between the count and the chevron,
 *   which then sits at the row's far end.
 * - **pill** — the label wears a soft pill (`groupPillFill`, `groupPillPadX`).
 *
 * A nested section below the roots steps its label down to medium. Type, ink
 * and metrics are the `ui/tokens/data-view` group's (`groupLabel` /
 * `groupCount` picks, the `group-header` metrics of `SectionHeaderRow`).
 */
export function DataViewGroupHeader({
  section,
  fold,
  actionSlot,
  summary,
  className,
  rename,
  holdsSelection = false,
  focusRef,
}: DataViewGroupHeaderProps): ReactNode {
  // A nested section's header below the roots steps its label down a weight
  // (medium, against a root's semibold), so the levels read apart.
  const sub = (section.nesting?.depth ?? 0) >= 1;
  const editing = rename?.editing === true;
  return (
    <SectionHeaderRow
      // While its name is edited the header is no toggle: the field cannot sit
      // inside the row's button, and a click in it must not fold the section.
      collapsible={!editing}
      focusRef={focusRef}
      // The `group` role: the heading of a group of rows, a value out of the
      // data (spelled as the data spells it), sized by the theme apart from
      // the rows it heads.
      variant="group"
      disclosure="trailing"
      rule
      ruleClassName={RULE_SHOWN}
      chevronClassName={CHEVRON_AT_REST}
      metrics="group-header"
      parts={HEADER_PARTS}
      selected={holdsSelection}
      data-holds-selection={holdsSelection ? "" : undefined}
      trigger={fold}
      className={cn(
        "rounded-group-header",
        // Holding the selection, the header wears the selected tier instead.
        !holdsSelection && "bg-group-header-fill",
        className,
      )}
      {...dataPart("dv.group-header")}
      // No slot and no summary ⇒ no trailing cluster at all: an empty one is
      // not nothing (a flex item spends the row's `gap`). A declared slot is
      // drawn even while its action is `null` — its reserved box is what
      // keeps the header's height independent of the action.
      actions={
        actionSlot === undefined && summary == null ? undefined : (
          <>
            {summary == null ? null : (
              <Text
                pick={DATA_VIEW_PICKS.groupCount}
                className="text-group-count-ink tabular-nums"
                {...dataPart("dv.group-summary")}
              >
                {summary}
              </Text>
            )}
            {actionSlot === undefined ? null : (
              // `reserve={0}`: no inline room held at rest, but at least one
              // xs control tall, with or without a button in it.
              <RowActions pin={null} reserve={0}>
                {actionSlot.action}
              </RowActions>
            )}
          </>
        )
      }
    >
      {identityMark(section)}
      {/* The label and its count are ONE run of words on one baseline (the
          mock's `align-items: baseline`): the row centres the run (and the
          identity mark, the rule, the chevron), and inside it the 11px count
          sits on the 13px label's baseline. Each centred on the row on its
          own, the count's baseline sat ~2px above the label's and read as a
          superscript (task-1796854680-4yrpoe). `yieldClass` keeps the
          label's truncation: the run gives below its content. */}
      {editing ? (
        // The name field takes the row's room (`w-full`), so it is a row
        // item of its own, never inside the run below (sized to its content,
        // which would leave the field its default width).
        <GroupRenameField
          name={typeof section.label === "string" ? section.label : ""}
          onDone={rename.onDone}
        />
      ) : null}
      <Inline
        gap="none"
        align="baseline"
        className={cn("gap-group-header", yieldClass("x"))}
      >
        {editing ? null : rename ? (
          <span
            onDoubleClick={(e) => {
              e.stopPropagation();
              rename.onStart();
            }}
          >
            <GroupLabel label={section.label} sub={sub} />
          </span>
        ) : (
          <GroupLabel label={section.label} sub={sub} />
        )}
        {/* The count right beside its label: a faint tally (`groupCountInk`) in
            the `groupCount` part, part of the label's run so the rule (under
            `rule`) starts after it. */}
        <Text
          pick={DATA_VIEW_PICKS.groupCount}
          className={cn("text-group-count-ink", GROUP_COUNT_CLASS)}
          {...dataPart("dv.group-count")}
        >
          {formatSectionCount(section.count)}
        </Text>
      </Inline>
    </SectionHeaderRow>
  );
}

/** The count's display, the theme's call (`groupCount`: `shown` / `hidden`). */
const GROUP_COUNT_CLASS = "[@container_style(--group-count:hidden)]:hidden";

/** A group header's inline name field: selected on open; Enter or blur
 *  commits the trimmed name (an empty one cancels), Escape cancels — and the
 *  blur that follows a settled edit commits nothing. */
function GroupRenameField({
  name,
  onDone,
}: {
  name: string;
  onDone: (name: string | null) => void;
}): ReactNode {
  const settled = useRef(false);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    // A section named right after it was made sits on screen already: focus
    // it without moving the page.
    focusElement(input.current, { reveal: false });
    input.current?.select();
  }, []);
  const done = (next: string | null) => {
    if (settled.current) return;
    settled.current = true;
    onDone(next);
  };
  const commit = (value: string) => {
    const next = value.trim();
    done(next.length > 0 ? next : null);
  };
  return (
    <Input
      ref={input}
      keep={transient(
        "one-shot inline rename: the rename mode itself does not survive a remount",
      )}
      defaultValue={name}
      aria-label="Section name"
      onBlur={(e) => commit(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit(e.currentTarget.value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          done(null);
        }
      }}
      {...dataPart("dv.group-rename")}
    />
  );
}
