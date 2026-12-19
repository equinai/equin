import {
  PICK_EMPHASES,
  PICK_FAMILIES,
  PICK_RUNGS,
} from "@plugins/primitives/plugins/css/plugins/text/core";
import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

/**
 * How a floating thing behaves and looks beyond its material (`material`) and
 * its corners / shadow (`shape` / `shadow`): how every floating panel
 * (`OverlayPanel`: popover, menu, select, dialog, hover card) ENTERS, and the
 * one-line tooltip's chrome (`TooltipContent`).
 *
 * Every default is the look the app had before the group existed, so a theme
 * that says nothing about it changes nothing: panels appear instantly (a 0ms
 * entry), and the tooltip is the popover-toned label with a faint ring, an
 * arrow and the `md` shadow, 4px off its trigger.
 */
export const overlayGroup = defineTokenGroup("overlay", {
  // The panel's entry (`overlay-enter`, app.css): it fades in from 0 while
  // moving from `overlayEnterTranslate` (a CSS `translate` value, e.g.
  // `0 4px` = rising 4px) and growing from `overlayEnterScale`, over
  // `overlayEnterDuration` along `overlayEnterEasing`; its exit
  // (`overlay-exit`) plays it back in three quarters of the time. Floating
  // surfaces (`surface-enter`, and `<Presence>`'s exit) share the duration,
  // easing and scale. `0ms` = instant. Off under
  // `prefers-reduced-motion: reduce`, whatever the theme says.
  overlayEnterDuration: { default: "140ms", label: "Panel entry duration" },
  overlayEnterEasing: { default: "ease-out", label: "Panel entry easing" },
  overlayEnterTranslate: {
    default: "0px 0px",
    label: "Panel entry offset",
  },
  overlayEnterScale: { default: "0.98", label: "Panel entry scale" },
  // The tooltip's fill and ink (`bg-tooltip` / `text-tooltip-foreground`).
  // Defaults = the popover's; an inverted tooltip sets the foreground as the
  // fill and the background as the ink.
  tooltipFill: { default: "var(--popover)", label: "Tooltip fill" },
  tooltipForeground: {
    default: "var(--popover-foreground)",
    label: "Tooltip text",
  },
  // Its 1px ring (`ring-tooltip-border`). Default = the foreground at 10%.
  tooltipBorder: {
    default: "color-mix(in oklab, var(--foreground) 10%, transparent)",
    label: "Tooltip ring",
  },
  // Its corners (`rounded-tooltip`). Default = the `rounded-md` step.
  tooltipRadius: {
    default: "calc(var(--radius) * 0.8)",
    label: "Tooltip radius",
  },
  // Its padding (`p-tooltip`). Defaults = the `md` / `xs` spacing steps.
  tooltipPadX: { default: "var(--space-md)", label: "Tooltip inline padding" },
  tooltipPadY: { default: "var(--space-xs)", label: "Tooltip block padding" },
  // The inset of a tooltip drawn as a card (`TooltipCardContent`, the
  // `part-tooltip-card` body): several lines read on hover. Default = the `sm`
  // step, tighter than a popover's inset (`popoverPad`), which holds controls.
  tooltipCardPad: { default: "var(--space-sm)", label: "Tooltip card padding" },
  // Its drop shadow (`shadow-tooltip`). Default = the `md` tier.
  tooltipShadow: { default: "var(--shadow-md)", label: "Tooltip shadow" },
  // How far it sits off its trigger (`tooltip-offset`, a margin on the side
  // facing the trigger, so placement and flipping account for it).
  tooltipOffset: { default: "4px", label: "Tooltip distance" },
  // Its words: which type ROLE they are set in — a value naming one of the
  // closed ladder's roles (`TYPE_ROLES`, text plugin), never a size — and
  // whether the role's strong weight is used (`regular` | `strong`; only the
  // roles with a strong step, `control` and `tag`, have one). Read by
  // `TooltipContent` through CSS style queries (`TOOLTIP_ROLE_CLASS`, ui-kit),
  // so the size, leading and weight stay the type-scale group's. Default =
  // the `caption` role, regular.
  tooltipRole: { default: "caption", label: "Tooltip type role" },
  tooltipEmphasis: { default: "regular", label: "Tooltip emphasis" },
  // The arrow's square (`tooltip-arrow`); `0px` draws no arrow.
  tooltipArrowSize: { default: "0.625rem", label: "Tooltip arrow size" },
  // The bottom selection pill (multi-select's `SelectionBar
  // placement="bottom"`): its corners (`rounded-selection-bar`), its block
  // padding (`py-selection-bar`) and how far it floats over the scroller's
  // bottom edge (`mb-selection-bar-lift`). Defaults = the `rounded-xl`, `xs`
  // and `md` steps it had before.
  selectionBarRadius: {
    default: "calc(var(--radius) * 1.4)",
    label: "Selection bar radius",
  },
  selectionBarPadY: {
    default: "var(--space-xs)",
    label: "Selection bar block padding",
  },
  selectionBarLift: {
    default: "var(--space-md)",
    label: "Selection bar distance from the bottom",
  },
  // The keyboard-key badge (`Kbd`, primitives/overlay/tooltip): every
  // shortcut hint — in a tooltip, a menu row, a search field (`/`), the top
  // search's active row (↵). Its fill, border and ink (`bg-kbd`,
  // `border-kbd-border`, `text-kbd-foreground`), corners (`rounded-kbd`),
  // height (`h-kbd`) and inline padding (`px-kbd`). Unset (`initial`, the
  // default), each is the base token it hard-coded before — `--muted`,
  // `--border`, `--muted-foreground`, the `rounded-md` step, 5 spacing units,
  // the `xs` step — read by the utility at the key itself, so a sub-theme or
  // a theme's own `spacing` / `radius` / palette reaches the key as before.
  kbdFill: { default: "initial", label: "Key fill" },
  kbdBorder: { default: "initial", label: "Key border" },
  kbdForeground: { default: "initial", label: "Key text" },
  kbdRadius: { default: "initial", label: "Key radius" },
  kbdHeight: { default: "initial", label: "Key height" },
  kbdPadX: { default: "initial", label: "Key inline padding" },
  // Its words, read through the role picker (`rolePickScope`, text): a rung,
  // a weight and a family of the closed `PICK_*` vocabulary, never a size.
  // Defaults = the `2xs` sub-scale, medium, mono it drew before. A mono face
  // other than the app's is the font-family group's `fontMono`.
  kbdRole: { default: "2xs", label: "Key type role", values: PICK_RUNGS },
  kbdEmphasis: {
    default: "medium",
    label: "Key emphasis",
    values: PICK_EMPHASES,
  },
  kbdFamily: { default: "mono", label: "Key family", values: PICK_FAMILIES },
  // The settings card's words (`ControlPanelCard`): the type each part picks
  // — a rung of the closed ladder, a shared weight, a family — read through
  // `<Text pick>` by var name (control-panel's `settings-picks.ts`, which
  // cannot import this group: theme-engine reaches back to it through
  // config_v2). Defaults = the rungs a control panel's own band label and
  // prose sit near, one step up for the title.
  settingsTitleRole: {
    default: "subheading",
    label: "Settings card title type role",
    values: PICK_RUNGS,
  },
  settingsTitleEmphasis: {
    default: "role",
    label: "Settings card title emphasis",
    values: PICK_EMPHASES,
  },
  settingsTitleFamily: {
    default: "role",
    label: "Settings card title family",
    values: PICK_FAMILIES,
  },
  settingsHeadingRole: {
    default: "label",
    label: "Settings section heading type role",
    values: PICK_RUNGS,
  },
  settingsHeadingEmphasis: {
    default: "semibold",
    label: "Settings section heading emphasis",
    values: PICK_EMPHASES,
  },
  settingsHeadingFamily: {
    default: "role",
    label: "Settings section heading family",
    values: PICK_FAMILIES,
  },
  settingsProseRole: {
    default: "caption",
    label: "Settings section prose type role",
    values: PICK_RUNGS,
  },
  settingsProseEmphasis: {
    default: "role",
    label: "Settings section prose emphasis",
    values: PICK_EMPHASES,
  },
  settingsProseFamily: {
    default: "role",
    label: "Settings section prose family",
    values: PICK_FAMILIES,
  },
});

export type OverlayTokenValues = {
  [K in keyof typeof overlayGroup.schema]: string;
};
