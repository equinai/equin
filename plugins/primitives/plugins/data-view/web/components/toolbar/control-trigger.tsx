import { useState, type ReactNode } from "react";
import { ControlPanelPopover } from "@plugins/primitives/plugins/css/plugins/control-panel/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import {
  Text,
  rolePickClass,
  rolePickScope,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { dataPart, type ToolbarPartForms } from "../../../core";
import { ROUND_AT_REST } from "./round-form";
import type { DataViewControlAction } from "../../slots";
import type { ToolbarControl, ToolbarPanel } from "./use-toolbar-controls";

/** A ghost trigger's ink at rest: the theme's `toolbarControlInk` (the
 *  band's text colour by default); it lifts to the foreground on hover. */
const TOOLBAR_CONTROL_INK = "text-toolbar-control";

/**
 * A panel trigger's button in the labelled form: as wide as its picker, on
 * the picker's corners (its hover and `secondary` fill follow the box). The
 * icon form (the default) is untouched: none of these apply.
 */
const LABELLED_TRIGGER = cn(
  "[@container_style(--toolbar-control-form:labelled)]:w-auto",
  "[@container_style(--toolbar-control-form:labelled)]:rounded-toolbar-picker",
);

/**
 * A labelled picker cell's inline padding, once the theme sets
 * `toolbarPickerPadX` (unset: the cell's own `px-sm` / `pl-sm pr-xs`).
 */
const PICKER_PAD =
  "[@container_not_style(--toolbar-picker-pad-x:initial)]:px-toolbar-picker";

/**
 * What a panel trigger draws inside its button: the control's glyph (the
 * icon form) and the labelled picker — the name in a label cell, then what it
 * is set to and a chevron, in one outlined box (`toolbarControlForm:
 * labelled`). ONE button either way: the theme's style query shows one form
 * and hides the other, so the popover keeps its one trigger. At rest (no
 * summary) the picker draws the name alone, in the value cell — "Filter ▾";
 * once set, the name moves to the label cell — "Group by │ Genre ▾".
 */
function TriggerGlyph({
  icon,
  label,
  value,
}: {
  icon: IconRef;
  label: string;
  value: string | null;
}): ReactNode {
  const pick = DATA_VIEW_PICKS.toolbarPicker;
  const words = rolePickClass(pick.fallback);
  return (
    <span className="contents">
      <span className="contents [@container_style(--toolbar-control-form:labelled)]:hidden">
        <Icon icon={icon} />
      </span>
      <span
        className="hidden [@container_style(--toolbar-control-form:labelled)]:contents"
        aria-hidden
      >
        <Clip
          as="span"
          className="block h-full border border-toolbar-picker-border rounded-toolbar-picker"
          style={rolePickScope(pick)}
        >
          <Line as="span" className="h-full">
            {value === null ? null : (
              <Line
                as="span"
                className={cn(
                  "h-full px-sm bg-toolbar-picker-label-fill text-toolbar-picker-label-ink",
                  PICKER_PAD,
                  words,
                )}
              >
                {label}
              </Line>
            )}
            <Line
              as="span"
              className={cn(
                "h-full max-w-(--toolbar-picker-value-max) gap-2xs pl-sm pr-xs bg-toolbar-picker-value-fill text-toolbar-picker-value-ink",
                PICKER_PAD,
                words,
              )}
            >
              {/* The control's glyph before its words, once the theme
                  shows it (`toolbarPickerGlyph: shown`). */}
              <span className="hidden [@container_style(--toolbar-picker-glyph:shown)]:contents">
                <Icon icon={icon} />
              </span>
              {/* The button's tooltip already says it in full: no second native one. */}
              <Text title="">{value ?? label}</Text>
              <span className="contents [@container_style(--toolbar-picker-chevron:hidden)]:hidden">
                <Icon icon={symbol("expand-more")} className="size-3.5" />
              </span>
            </Line>
          </Line>
        </Clip>
      </span>
    </span>
  );
}

/**
 * ONE trigger for every toolbar control — there is no branch on which control it
 * is drawing. The toolbar used to hand-roll a `*BuilderTrigger` per control, each
 * with its own popover width and its own idea of what "active" looks like; the
 * only thing they actually differed in was an icon and a word.
 *
 * **It draws one form in every surface and at every width** — icon-only by
 * default; a theme may draw every panel trigger as a labelled picker
 * (`toolbarControlForm: labelled` — the name, then what it is set to), still
 * one form at every width — but for a promoted setting the surface asked to
 * draw inline (`promote.inline`, a slider), which is its own control rather
 * than a trigger, and an action control, which keeps its glyph. A ghost `IconButton`
 * at rest; `secondary` once the control is narrowing what you see. Nothing else
 * changes — no summary text on the button, no `+N` badge, and above all no
 * width-dependent form. A control that reads one way in a wide pane and another
 * way in a sidebar is the inconsistency this whole registry exists to remove, and
 * the toolbar's one line is the scarcest space in the app — in the agent-manager
 * sidebar, two summary pills consumed the whole bar.
 *
 * **The summary is still what the closed state says — in words, not in pixels.**
 * `control.summary(ctx)` feeds the accessible name and the tooltip, so hovering an
 * active Filter tells you "Filter: Status is none of 2 +1" and a screen reader is
 * told the same thing without ever opening the panel. `spoken` is the arm for a
 * label leaning on a glyph ("Updated ↓" reads as nothing aloud), and `+N` is
 * spelled out there because a bare number beside a phrase is ambiguous with no
 * visual context. The compact fold spends the same summary as visible text, on
 * rows that have room for it.
 */
export function ControlTrigger({
  control,
  form = "ghost",
}: {
  control: ToolbarControl;
  /** The trigger's shape — the arrangement's `forms.controls`. */
  form?: ToolbarPartForms["controls"];
}): ReactNode {
  switch (control.kind) {
    case "panel":
      return <PanelTrigger panel={control.panel} form={form} />;
    case "action":
      return <ActionTrigger action={control.action} form={form} />;
    // A promoted setting drawn inline (a slider) is its own control here.
    case "inline":
      return control.render();
  }
}

/**
 * An action control's trigger: the same ghost `IconButton` as a panel's, but
 * it acts on click instead of opening a panel. Its label (tooltip + accessible
 * name) and glyph are the action's current ones — "Expand all" ⇄ "Collapse
 * all" — and it is never `secondary`: an action narrows nothing.
 */
function ActionTrigger({
  action,
  form,
}: {
  action: DataViewControlAction;
  form: ToolbarPartForms["controls"];
}): ReactNode {
  return (
    <IconButton
      icon={action.icon}
      label={action.label}
      tooltip={action.label}
      variant="ghost"
      shape={form === "round" ? "pill" : "default"}
      className={form === "round" ? ROUND_AT_REST : TOOLBAR_CONTROL_INK}
      onClick={action.run}
      {...dataPart("dv.control")}
    />
  );
}

function PanelTrigger({
  panel,
  form,
}: {
  panel: ToolbarPanel;
  /**
   * The trigger's shape — the arrangement's `forms.controls`. `round` is the
   * same icon button drawn as a circle (a pill with no label), whose glyph
   * rests in the faint text tier and lifts to the text colour on hover.
   */
  form: ToolbarPartForms["controls"];
}): ReactNode {
  const [open, setOpen] = useState(false);
  // Pure — no panel is mounted to compute it (`useToolbarControls`).
  const { summary } = panel;
  // `secondary` only while it narrows what you see — a promoted setting
  // (configuration) says what it is set to in words only.
  const active = summary !== null && panel.narrows;

  const suffix = summary?.more ?? 0;
  const label = summary
    ? `${panel.label}: ${summary.spoken ?? summary.label}` +
      (suffix ? `, +${suffix} more` : "")
    : panel.label;
  const tooltip = summary
    ? `${panel.label}: ${summary.label}` + (suffix ? ` +${suffix}` : "")
    : panel.label;

  return (
    <ControlPanelPopover
      open={open}
      onOpenChange={setOpen}
      align="end"
      label={panel.label}
      trigger={
        <IconButton
          icon={
            <TriggerGlyph
              icon={panel.icon}
              label={panel.label}
              value={
                summary ? summary.label + (suffix ? ` +${suffix}` : "") : null
              }
            />
          }
          label={label}
          tooltip={tooltip}
          variant={active ? "secondary" : "ghost"}
          shape={form === "round" ? "pill" : "default"}
          className={cn(
            !active && (form === "round" ? ROUND_AT_REST : TOOLBAR_CONTROL_INK),
            LABELLED_TRIGGER,
          )}
          {...dataPart("dv.control")}
        />
      }
    >
      {panel.render()}
    </ControlPanelPopover>
  );
}
